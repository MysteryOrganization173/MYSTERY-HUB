import {mashupPlans,readiness,releaseMode} from '../data/mashup.js';
import {directCatalogue} from '../data/directSupplierCatalog.js';
import {qualifiedRestorationReader, coversMtnRestoration, type RestorationReader} from './mtnRestoration.js';
import {supplierFundingEnabled, SupplierFundingStore} from '../db/supplierFundingStore.js';
import {directRoutePolicy} from './directRoutePolicy.js';
import {createHash, randomUUID} from 'node:crypto';
import { FinanceStore, FinanceError, type FinanceTx } from '../db/financeStore.js';
import { AdminAuditStore } from '../db/adminAuditStore.js';
import { AUTHORITATIVE_PRODUCTS } from '../data/productCatalog.js';
import { FulfilmentService } from './fulfilmentService.js';
import { sharedMerchantCheckoutAvailable } from '../../shared/paymentAvailability.js';
import { underNodeTest } from '../../shared/testRuntime.js';
import {
  CONTROL_LIMITS, OPERATING_STATES, SERVICE_SCOPES, accraDate, blocksPurchases, controlFor, isAccraDate, isPlainText, namesSupplier,
  normalizeControls, publicControls, type ControlService, type OperatingState, type ServiceControl, type ServiceControlsDoc,
} from '../../shared/serviceControls.js';
import {
  ANNOUNCEMENT_LIMITS, announcementProblems, normalizeAnnouncements, publicAnnouncements, type Announcement, type AnnouncementsDoc,
} from '../../shared/announcements.js';

/**
 * Mystery Hub 3.6.3 Release B · the Service Control Center on the server.
 *
 * Storage: the existing commercial settings table (finance_config), keys `service-controls` and
 * `service-announcements`, written only inside a FinanceStore transaction under an advisory lock, compared against the
 * version the Admin reviewed (409 on a conflict) and recorded in the Admin audit log. No new table, no migration.
 *
 * Reads: one shared snapshot per process, cached for 15 s and refreshed by any save in this process, so public pages
 * and the catalogue cost at most two small reads per 15 s. If a refresh fails, the last good snapshot keeps applying;
 * with none, the read fails and so does the catalogue (purchases are never opened by an error).
 */
const CONTROLS_KEY = 'service-controls', ANNOUNCEMENTS_KEY = 'service-announcements';
const CACHE_MS = 15_000;
interface Snapshot { at: number; controls: ServiceControlsDoc; announcements: AnnouncementsDoc }
// generation: bumped by every save in this process, so a read that started before the save can never put the older
// record back in the cache. lastGood: the newest successful read, used only when a refresh fails.
let cache: Snapshot | null = null, flight: Promise<Snapshot> | null = null, lastGood: Snapshot | null = null, generation = 0;
// Under the test runner only: the regression suite starts with nothing paused unless a test opts in.
let shippedInTests = false;

const readControls = (stored: unknown) => underNodeTest && !shippedInTests && !stored ? { version: 'test-empty', source: 'saved' as const, controls: [] } : normalizeControls(stored);
const readAnnouncements = (stored: unknown) => underNodeTest && !shippedInTests && !stored ? { version: 'test-empty', source: 'saved' as const, items: [] } : normalizeAnnouncements(stored);

const lock = async (tx: FinanceTx) => { if (tx.client) await tx.client.query("SELECT pg_advisory_xact_lock(hashtextextended('service-control', 0))"); };

export class ServiceControlService {
  static now = () => new Date();

  static restorationReader(): RestorationReader | null { return qualifiedRestorationReader; }
  static async restorationRevision(tx:FinanceTx) {
    const keys = ['direct-pricing','economics:data','direct-campaign','welcome-offer'];
    const values = [];
    for (const key of keys) values.push(await tx.config(key));
    return createHash('sha256').update(JSON.stringify(values)).digest('hex');
  }

  /** Runs on the existing three-minute reconciliation tick. No DB or provider calls without a qualified reader. */
  static async tryMtnRestoration() {
    const reader = this.restorationReader();
    if (!reader || !supplierFundingEnabled() || !sharedMerchantCheckoutAvailable('data')) return false;
    const current = readControls(await FinanceStore.readConfig(CONTROLS_KEY));
    const arm = controlFor(current,'data','mtn');
    if (!arm?.autoRestore || !arm.actorId || arm.state !== 'maintenance') return false;
    const actor = arm.actorId;
    const leaseKey = 'mtn-service-restoration-lease';
    const readArm = async (tx:FinanceTx) => {
      await lock(tx);
      const doc = readControls(await tx.config(CONTROLS_KEY));
      const latest = controlFor(doc,'data','mtn');
      if (!latest?.autoRestore || latest.actorId !== actor || latest.state !== 'maintenance' || latest.revision !== arm.revision) return null;
      if (tx.client && !(await tx.client.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND status='active'",[actor])).rowCount) return null;
      return doc;
    };
    const nonce = randomUUID();
    const leased = await FinanceStore.transaction(actor,async tx=>{
      if (!await readArm(tx)) return false;
      const previous = await tx.config(leaseKey);
      const now = this.now().getTime();
      if (previous?.revision === arm.revision && previous.nextAt > now) return false;
      const attempts = previous?.revision === arm.revision ? Math.min(previous.attempts+1,4) : 1;
      await tx.saveConfig(leaseKey,{nonce,revision:arm.revision,attempts,nextAt:now+180_000*2**(attempts-1)});
      return true;
    });
    if (!leased) return false;
    const evidence = await reader();
    if (!evidence) return false;
    const saved = await FinanceStore.transaction(actor,async tx=>{
      const doc = await readArm(tx);
      if (!doc || (await tx.config(leaseKey))?.nonce !== nonce || !supplierFundingEnabled()) return null;
      const policy = await directRoutePolicy(tx.client,true);
      if (policy.revision !== evidence.policyRevision || policy.networks.mtn.paused.includes(evidence.provider) ||
          !policy.costs.paystack || !policy.costs.wallet) return null;
      if (tx.client) await tx.client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('commercial-policy',0))");
      if (await this.restorationRevision(tx) !== evidence.commercialRevision) return null;
      const prices = await tx.config('direct-pricing');
      const ids = directCatalogue.map(entry=>entry.product).filter(p=>p.isActive && p.network==='mtn' && (prices?.products?.[p.id]?.enabled ?? true)).map(p=>p.id);
      const funding = await SupplierFundingStore.snapshot(tx.client);
      const available = funding.wallets.find(w=>w.provider===evidence.provider)?.availableMinor;
      if (available == null || !coversMtnRestoration(evidence,ids,BigInt(available),this.now().getTime())) return null;
      const next: ServiceControl = {...arm,autoRestore:undefined,state:'delayed',revision:arm.revision+1,
        expectedRestoration:null,title:'MTN Data is open with delays',message:'You can place an MTN Data order. Delivery may take longer while network service recovers.',
        updatedAt:this.now().toISOString()};
      const result = {version:randomUUID(),controls:[...doc.controls.filter(c=>c.scope!==arm.scope),next]};
      await tx.saveConfig(CONTROLS_KEY,result);
      await tx.audit(actor,'service_control_automatic_restoration',arm.scope,{authorizedRevision:arm.revision,state:'delayed',supplier:evidence.provider,observedAt:evidence.observedAt});
      return result;
    });
    if (saved) this.remember({controls:normalizeControls(saved)});
    return Boolean(saved);
  }

  /** Tests only: use the shipped defaults (the Release A record) when nothing is saved, and drop the cache. */
  static useShippedDefaultsForTests(on: boolean) {
    if (!underNodeTest) throw new Error('Only tests can change service control defaults.');
    shippedInTests = on; cache = null; flight = null; lastGood = null; generation++;
  }
  static invalidate() { cache = null; flight = null; generation++; }
  /** After a save in this process: serve what was just committed at once, without a cold read for every request. */
  private static remember(part: Partial<Pick<Snapshot, 'controls' | 'announcements'>>) {
    generation++; flight = null;
    cache = cache ? { ...cache, ...part, at: Date.now() } : null;
    if (cache) lastGood = cache;
  }

  static async snapshot(): Promise<Snapshot> {
    const now = Date.now();
    if (cache && now - cache.at < CACHE_MS) return cache;
    if (!flight) {
      const mine = generation;
      const current: Promise<Snapshot> = Promise.all([FinanceStore.readConfig(CONTROLS_KEY), FinanceStore.readConfig(ANNOUNCEMENTS_KEY)])
        .then(([c, a]) => {
          const snap = { at: Date.now(), controls: readControls(c), announcements: readAnnouncements(a) };
          if (mine === generation) { cache = snap; lastGood = snap; }
          return snap;
        })
        .catch((error) => { if (lastGood) return lastGood; throw error; })
        .finally(() => { if (flight === current) flight = null; });
      flight = current;
    }
    return flight;
  }

  /** The control refusing new purchases of this service on this network, or null. */
  static async purchaseBlock(service: ControlService, network: string): Promise<ServiceControl | null> {
    const control = controlFor((await this.snapshot()).controls, service, network);
    return control && blocksPurchases(control.state) ? control : null;
  }
  /**
   * Networks whose purchases of this service are refused right now. Inside a database transaction it reads through
   * that transaction's own connection: a second pool connection per transaction could exhaust the pool under load.
   */
  static async blockedNetworks(service: ControlService, tx?: FinanceTx): Promise<Set<string>> {
    const controls = tx ? readControls(await tx.config(CONTROLS_KEY)) : (await this.snapshot()).controls;
    return new Set(controls.controls.filter((c) => blocksPurchases(c.state) && c.scope.startsWith(`${service}:`)).map((c) => c.scope.split(':')[1]));
  }

  /** What every customer page reads: non-operational scopes and live announcements, customer words only. */
  static async publicStatus() {
    const snap = await this.snapshot();
    return { mashupRelease:releaseMode(),version: `${snap.controls.version}~${snap.announcements.version}`, serverDate: accraDate(this.now()), controls: publicControls(snap.controls), announcements: publicAnnouncements(snap.announcements, this.now().getTime()) };
  }

  /** The Admin view: every scope with its manual state and the other restrictions that still apply, plus history. */
  static async admin() {
    const [storedControls, storedAnnouncements, prices] = await Promise.all([FinanceStore.readConfig(CONTROLS_KEY), FinanceStore.readConfig(ANNOUNCEMENTS_KEY), FinanceStore.readConfig('direct-pricing')]);
    const controls = readControls(storedControls), announcements = readAnnouncements(storedAnnouncements);
    const scopes = SERVICE_SCOPES.map((scope) => {
      const control = controlFor(controls, scope.service, scope.network)!;
      const dataProducts = scope.service === 'data' ? Object.values(AUTHORITATIVE_PRODUCTS).filter((p) => p.network === scope.network) : null;
      const enabled = dataProducts ? dataProducts.filter((p) => p.isActive && ((prices as any)?.products?.[p.id]?.enabled ?? true)).length : null;
      // Route configuration only (no supplier request): whether a qualified route accepts new orders here.
      let route: 'configured' | 'unavailable' = 'configured';
      if(scope.service==='mashup'){
        const ready=mashupPlans.filter(p=>readiness(p)==='qualified').length;
        return {...scope,control,blocksPurchases:blocksPurchases(control.state),products:{enabled:ready,total:mashupPlans.length},
          paymentPermitted:ready>0,route:ready?'configured':'unavailable',readiness:mashupPlans.map(p=>({id:p.id,reason:readiness(p)}))};
      }
      try { FulfilmentService.resolveRoute({ service: scope.service, network: scope.network }); } catch { route = 'unavailable'; }
      return { ...scope, control, ...(scope.id==='data:mtn'?{restorationAvailable:Boolean(this.restorationReader()) && supplierFundingEnabled()}:{}), blocksPurchases: blocksPurchases(control.state), products: dataProducts ? { enabled, total: dataProducts.length } : null, paymentPermitted: sharedMerchantCheckoutAvailable(scope.service), route };
    });
    const audit = (await AdminAuditStore.findRecent(300)).filter((a) => a.action.startsWith('service_control_') || a.action.startsWith('service_announcement_') || a.action === 'website_presentation_changed').slice(0, 30);
    return { serverDate: accraDate(this.now()), controls: { version: controls.version, source: controls.source, unreadable: Boolean(controls.unreadable) }, announcements: { version: announcements.version, source: announcements.source, items: announcements.items }, scopes, audit };
  }

  /** The change is already committed: a failure to re-read the view must not be reported as "nothing changed". */
  private static async viewAfterSave() { try { return await this.admin(); } catch { return null; } }

  static async saveControl(adminId: string, input: any) {
    if (input?.confirmed !== true) throw new FinanceError('Confirm this change.');
    const scope = SERVICE_SCOPES.find((s) => s.id === input.scope);
    if (!scope) throw new FinanceError('Choose a service.');
    const state = input.state as OperatingState;
    if (!OPERATING_STATES.includes(state)) throw new FinanceError('Choose an operating state.');
    const title = typeof input.title === 'string' ? input.title.trim() : '', message = typeof input.message === 'string' ? input.message.trim() : '', existingOrders = typeof input.existingOrders === 'string' ? input.existingOrders.trim() : '';
    if (!isPlainText(title, CONTROL_LIMITS.title, false) || !isPlainText(message, CONTROL_LIMITS.message, false) || !isPlainText(existingOrders, CONTROL_LIMITS.existingOrders, false)) throw new FinanceError('Customer words must be plain text within the length limits.');
    if (state !== 'operational' && (!title || !message)) throw new FinanceError('Write the customer title and message for this state.');
    if ([title, message, existingOrders].some(namesSupplier)) throw new FinanceError('Customer words must not name a supplier or reseller arrangement.');
    // An operational service has nothing to restore: any date sent with it is dropped, so no stale expectation lingers.
    const expectedRestoration = state === 'operational' || input.expectedRestoration === null || input.expectedRestoration === '' || input.expectedRestoration === undefined ? null : input.expectedRestoration;
    if (expectedRestoration !== null && !isAccraDate(expectedRestoration)) throw new FinanceError('The expected restoration date is not valid.');
    if (typeof input.expectedVersion !== 'string') throw new FinanceError('Refresh before saving.', 409);
    if (input.autoRestore === true && (scope.id !== 'data:mtn' || state !== 'maintenance' ||
        !this.restorationReader() || !supplierFundingEnabled())) throw new FinanceError('Automatic restoration requires a qualified MTN recovery signal and funded checkout.',409);
    const result = await FinanceStore.transaction(adminId, async (tx) => {
      await lock(tx);
      const current = readControls(await tx.config(CONTROLS_KEY));
      if (current.version !== input.expectedVersion) throw new FinanceError('Someone else changed the service controls. Refresh, review, then save again.', 409);
      const previous = controlFor(current, scope.service, scope.network)!;
      const next: ServiceControl = { ...(input.autoRestore === true ? {autoRestore:true as const} : {}), scope: scope.id, state, title, message, existingOrders, expectedRestoration, revision: previous.revision + 1, updatedAt: this.now().toISOString(), actorId: adminId };
      const doc = { version: randomUUID(), controls: [...current.controls.filter((c) => c.scope !== scope.id), next], updatedAt: next.updatedAt, actorId: adminId };
      await tx.saveConfig(CONTROLS_KEY, doc);
      await tx.audit(adminId, 'service_control_changed', scope.id, {
        previous: { state: previous.state, title: previous.title, expectedRestoration: previous.expectedRestoration },
        next: { state, title, expectedRestoration, autoRestore:next.autoRestore === true },
        effect: blocksPurchases(state) ? 'new_purchases_refused' : blocksPurchases(previous.state) ? 'manual_pause_lifted' : 'no_purchase_change',
      });
      return doc;
    });
    this.remember({ controls: normalizeControls(result) });
    return { saved: result.version, view: await this.viewAfterSave() };
  }

  /** create | update | publish | unpublish | archive one announcement. */
  static async saveAnnouncement(adminId: string, input: any) {
    if (input?.confirmed !== true) throw new FinanceError('Confirm this change.');
    const action = input.action;
    if (!['create', 'update', 'publish', 'unpublish', 'archive'].includes(action)) throw new FinanceError('Unknown announcement action.');
    if (typeof input.expectedVersion !== 'string') throw new FinanceError('Refresh before saving.', 409);
    const fields = (raw: any): Omit<Announcement, 'id' | 'status' | 'revision' | 'updatedAt' | 'actorId'> => {
      const a = raw || {};
      const picked = {
        name: String(a.name ?? '').trim(), title: String(a.title ?? '').trim(), summary: String(a.summary ?? '').trim(), details: String(a.details ?? '').trim(),
        severity: a.severity, scope: a.scope, placement: a.placement, pages: Array.isArray(a.pages) ? a.pages : [], audience: a.audience, dismissible: a.dismissible,
        startsAt: a.startsAt || null, endsAt: a.endsAt || null, expectedRestoration: a.expectedRestoration || null, cta: a.cta || null,
      };
      const problems = announcementProblems(picked as Partial<Announcement>);
      if (problems.length) throw new FinanceError(problems.join(' '));
      return picked as any;
    };
    const result = await FinanceStore.transaction(adminId, async (tx) => {
      await lock(tx);
      const current = readAnnouncements(await tx.config(ANNOUNCEMENTS_KEY));
      if (current.version !== input.expectedVersion) throw new FinanceError('Someone else changed the announcements. Refresh, review, then save again.', 409);
      const now = this.now().toISOString();
      let items = current.items.map((a) => ({ ...a, pages: [...a.pages] }));
      let target: Announcement;
      if (action === 'create') {
        if (items.filter((a) => a.status !== 'archived').length >= ANNOUNCEMENT_LIMITS.items) throw new FinanceError('Archive an old announcement first.');
        target = { id: randomUUID(), ...fields(input.announcement), status: 'draft', revision: 1, updatedAt: now, actorId: adminId };
        items = [target, ...items].slice(0, ANNOUNCEMENT_LIMITS.items);
      } else {
        const index = items.findIndex((a) => a.id === input.id);
        if (index < 0) throw new FinanceError('That announcement no longer exists. Refresh.', 409);
        const before = items[index];
        if (action === 'update') {
          if (before.status === 'archived') throw new FinanceError('Archived announcements cannot be edited.');
          const next = fields(input.announcement);
          // A material change (words, scope, placement) shows again to customers who hid the previous revision.
          const material = ['title', 'summary', 'details', 'severity', 'scope', 'placement', 'expectedRestoration'].some((k) => JSON.stringify((before as any)[k]) !== JSON.stringify((next as any)[k]));
          target = { ...before, ...next, revision: material ? before.revision + 1 : before.revision, updatedAt: now, actorId: adminId };
        } else {
          if (before.status === 'archived' && action !== 'archive') throw new FinanceError('Archived announcements stay archived.');
          target = { ...before, status: action === 'publish' ? 'published' : action === 'unpublish' ? 'draft' : 'archived', updatedAt: now, actorId: adminId };
        }
        items[index] = target;
      }
      const doc = { version: randomUUID(), items, updatedAt: now, actorId: adminId };
      await tx.saveConfig(ANNOUNCEMENTS_KEY, doc);
      await tx.audit(adminId, `service_announcement_${action}`, target.id, { title: target.title, status: target.status, scope: target.scope, placement: target.placement, revision: target.revision });
      return { doc, id: target.id };
    });
    this.remember({ announcements: normalizeAnnouncements(result.doc) });
    return { saved: result.doc.version, id: result.id, view: await this.viewAfterSave() };
  }
}
