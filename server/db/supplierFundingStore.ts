import type { SupplierFundingOverview } from '../../shared/supplierRouting.js';
import { directRoutePolicy } from '../services/directRoutePolicy.js';
import type { PoolClient } from 'pg';
import { getPool } from './connection.js';
import { lockAssistedRecipient } from './assistedOrderConcurrency.js';
import { FinanceError } from './financeStore.js';
import type { OrderRecord } from '../types/orders.js';

const wallets = 'mysteryhub_operations.supplier_funding_wallets';
const commitments = 'mysteryhub_operations.supplier_funding_commitments';
const freshnessSeconds = 30;
const reserves = { success_biz_hub: 0, telcogh: 0 } as const;
type Provider = keyof typeof reserves;
type Wallet = { observed_minor: string | null; observed_at: string | null; reserve_minor: string; opening_exposure_minor: string | null; fresh: boolean };
type Commitment = { provider: string; currency: string; cost_minor: string; offer_ref: string; attempted_at: Date | null; released_at: Date | null; reacquired_at: Date | null };

export const supplierFundingEnabled = () => process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED === 'true';
export const isFundedTelecom = (order: Pick<OrderRecord, 'service_type'>) =>
  order.service_type == null || ['data', 'airtime', 'instant_bundle'].includes(order.service_type);

export class SupplierFundingUnavailable extends FinanceError {
  constructor() {
    super('Supplier funding is temporarily unavailable. Please try again shortly.', 503);
  }
}

function db() {
  const pool = getPool();
  if (!pool) throw new SupplierFundingUnavailable();
  return pool;
}

function reserveFor(provider: string) {
  if (!Object.hasOwn(reserves, provider)) throw new SupplierFundingUnavailable();
  return reserves[provider as Provider];
}

function terms(order: OrderRecord) {
  const cost = order.service_type === 'airtime' ? order.face_value_minor : order.supplier_cost_minor;
  const offer = order.supplier_offer_ref;
  const provider = order.supplier_provider;
  if (!provider || order.currency !== 'GHS' || typeof cost !== 'number' || !Number.isSafeInteger(cost) || cost <= 0 || !offer || offer.length > 200) {
    throw new SupplierFundingUnavailable();
  }
  reserveFor(provider);
  return { provider, cost, offer };
}

// Pool exhaustion, lock timeout and schema availability all fail closed.
export async function fundingTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '3s'");
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function lockWallet(client: PoolClient, provider: string) {
  const wallet = (await client.query<Wallet>(`SELECT observed_minor, observed_at::text AS observed_at, reserve_minor, opening_exposure_minor,
    COALESCE(observed_at > clock_timestamp() - $2 * interval '1 second', false) AS fresh
    FROM ${wallets} WHERE provider=$1 AND currency='GHS' FOR UPDATE`, [provider, freshnessSeconds])).rows[0];
  if (!wallet || Number(wallet.reserve_minor) !== reserveFor(provider)) throw new SupplierFundingUnavailable();
  return wallet;
}

// The retail wallet remains independently configured. Developer admission
// may require a stricter minimum and needs an explicit reviewed threshold.
export function developerReserve() {
  const raw=process.env.DEVELOPER_TELCOGH_RESERVE_MINOR;
  return raw && /^(?:0|[1-9][0-9]{0,11})$/.test(raw) ? Number(raw) : null;
}
async function developerExposure(client:Pick<PoolClient, "query">, at:string|null) {
  const result=await client.query(`SELECT
    COALESCE(sum(cost) FILTER(WHERE financial='reserved' AND attempted_at IS NULL),0)::text AS reserved,
    COALESCE(sum(cost) FILTER(WHERE financial='reserved' AND attempted_at IS NOT NULL),0)::text AS pending,
    COALESCE(sum(cost) FILTER(WHERE financial<>'reserved'),0)::text AS recent,
    count(*) FILTER(WHERE cost IS NULL OR cost<=0) AS missing
    FROM mysteryhub_developers.purchases WHERE environment='live' AND
      (financial='reserved' OR (financial<>'reserved' AND attempted_at IS NOT NULL AND updated_at >= $1))`,[at]);
  const {reserved,pending,recent,missing}=result.rows[0];
  return {reserved,pending,recent,missing:Number(missing),total: BigInt(reserved)+BigInt(pending)+BigInt(recent)};
}

async function available(client: PoolClient, provider: string, wallet: Wallet) {
  if (!wallet.fresh || wallet.observed_at == null || wallet.observed_minor == null || wallet.opening_exposure_minor == null) throw new SupplierFundingUnavailable();
  const result = await client.query<{ open_minor: string }>(`SELECT COALESCE(sum(cost_minor),0)::text AS open_minor
    FROM ${commitments} WHERE provider=$1 AND currency='GHS'
    AND settled_observed_at IS NULL AND (released_at IS NULL OR reacquired_at IS NOT NULL)`, [provider]);
  let developerCost = 0n;
  if (provider === 'telcogh') {
    // A commercial pause must not make commitments disappear from retail admission.
    const exists=(await client.query("SELECT to_regclass('mysteryhub_developers.purchases') IS NOT NULL AS installed")).rows[0].installed;
    if (exists) {
      const exposure=await developerExposure(client,wallet.observed_at);
      if(exposure.missing) throw new SupplierFundingUnavailable();
      developerCost=exposure.total;
    } else if (process.env.DEVELOPER_RESALE_APPROVED==='true') throw new SupplierFundingUnavailable();
  }
  return BigInt(wallet.observed_minor) - developerCost - BigInt(wallet.reserve_minor) - BigInt(wallet.opening_exposure_minor) - BigInt(result.rows[0].open_minor);
}

export class SupplierFundingStore {
  static async checkDeveloperCapacity(client:PoolClient, cost:number) {
    const floor=developerReserve();
    if(!supplierFundingEnabled()||floor===null||!Number.isSafeInteger(cost)||cost<0) throw new SupplierFundingUnavailable();
    const wallet=await lockWallet(client,'telcogh');
    const extra=Math.max(0,floor-Number(wallet.reserve_minor));
    if (await available(client,'telcogh',wallet) < BigInt(cost)+BigInt(extra)) throw new SupplierFundingUnavailable();
  }

  // Snapshot reads do not lock or perform provider requests. Only the locked
  // admission above can commit a new obligation.
  static async developerCapacity(client:PoolClient){
    const floor=developerReserve();
    const installed=(await client.query("SELECT to_regclass('mysteryhub_operations.supplier_funding_wallets') AS wallet,to_regclass('mysteryhub_operations.supplier_funding_commitments') AS commitments")).rows[0];
    if(!installed.wallet||!installed.commitments||!supplierFundingEnabled())return {state:'unconfigured',floor};
    const snapshot=await this.readFunding(client, false);
    const wallet=snapshot.wallets.find(w=>w.provider==='telcogh');
    if(!wallet)return {state:'awaiting_observation',floor};
    const {reserved,pending,recent,total,missing}=await developerExposure(client,wallet.observedAt);
    const effectiveFloor=floor===null?null:Math.max(floor,Number(wallet.reserveMinor));
    const capacity=wallet.availableMinor===null||missing||effectiveFloor===null?null:
      BigInt(wallet.availableMinor)-total-BigInt(effectiveFloor)+BigInt(wallet.reserveMinor);
    return {state:!wallet.observationFresh?'stale':capacity===null?'unqualified':capacity<=0n?'exhausted':'current',
      floor:effectiveFloor,observed:wallet.observedMinor,observedAt:wallet.observedAt,retail:wallet.committedMinor,
      opening:wallet.openingExposureMinor,reserved,pending,recent,capacity:capacity?.toString()??null};
  }

  // Timestamp the start with the database clock, before the uncached provider read.
  static async observe<T extends { currency: string; balancePesewas: number }>(provider: string, read: () => Promise<T>): Promise<T> {
    if (!supplierFundingEnabled()) return read();
    try {
      const pool = db();
      const reserve = reserveFor(provider);
      const started = (await pool.query<{ started: string }>('SELECT clock_timestamp()::text AS started')).rows[0].started;
      const balance = await read();
      if (balance.currency !== 'GHS' || !Number.isSafeInteger(balance.balancePesewas) || balance.balancePesewas < 0) throw new SupplierFundingUnavailable();
      const published = await pool.query(`WITH published AS (INSERT INTO ${wallets} AS w(provider,currency,reserve_minor,observed_minor,observed_at)
        SELECT $1,'GHS',$2,$3,$4::timestamptz WHERE $4::timestamptz > clock_timestamp() - $5 * interval '1 second'
        ON CONFLICT (provider,currency) DO UPDATE SET observed_minor=EXCLUDED.observed_minor,observed_at=EXCLUDED.observed_at
        WHERE w.observed_at IS NULL OR w.observed_at < EXCLUDED.observed_at
        RETURNING provider,currency,observed_at
      ), settled AS (
        UPDATE ${commitments} c SET settled_observed_at=p.observed_at FROM published p
        WHERE c.provider=p.provider AND c.currency=p.currency AND c.settled_observed_at IS NULL
          AND c.deduction_confirmed_at < p.observed_at
      ) SELECT provider FROM published`, [provider, reserve, balance.balancePesewas, started, freshnessSeconds]);
      if (!published.rowCount && !(await pool.query(`SELECT 1 FROM ${wallets} WHERE provider=$1 AND currency='GHS'
        AND observed_at >= $2::timestamptz AND observed_at > clock_timestamp() - $3 * interval '1 second'`, [provider, started, freshnessSeconds])).rowCount) {
        throw new SupplierFundingUnavailable();
      }
      return balance;
    } catch {
      throw new SupplierFundingUnavailable();
    }
  }

  /** Called in the same transaction as the order insert and any Wallet debit. */
  static async reserve(client: PoolClient, order: OrderRecord) {
    if (!supplierFundingEnabled() || !isFundedTelecom(order)) return;
    try {
      const { provider, cost, offer } = terms(order);
      await client.query("SET LOCAL lock_timeout = '3s'");
      const routed = order.service_type === 'data' && ['mtn','telecel'].includes(order.network) && !order.store_context &&
        ['paystack','wallet'].includes(order.payment_provider);
      if (routed) {
        const decision = order.commercial_context?.routeDecision;
        const policy = await directRoutePolicy(client,true);
        if (!decision || decision.revision !== policy.revision || decision.supplier !== provider ||
            decision.costMinor !== cost || decision.offer !== offer || decision.contributionMinor < 0 ||
            decision.observedAt > Date.now() || Date.now()-decision.observedAt >= 30_000) throw new SupplierFundingUnavailable();
      }
      const wallet = await lockWallet(client, provider);
      const existing = (await client.query<Commitment>(`SELECT * FROM ${commitments} WHERE order_id=$1`, [order.id])).rows[0];
      if (existing) {
        if (existing.provider !== provider || Number(existing.cost_minor) !== cost || existing.offer_ref !== offer || existing.released_at || existing.attempted_at) throw new SupplierFundingUnavailable();
        return;
      }
      if (await available(client, provider, wallet) < BigInt(cost)) throw new SupplierFundingUnavailable();
      await client.query(`INSERT INTO ${commitments}(order_id,provider,currency,cost_minor,offer_ref,reservation_balance_minor,reservation_observed_at)
        VALUES($1,$2,'GHS',$3,$4,$5,$6)`, [order.id, provider, cost, offer, wallet.observed_minor, wallet.observed_at]);
    } catch {
      throw new SupplierFundingUnavailable();
    }
  }



  /** Check remaining wallet-wide coverage before presenting any payable session. */
  static async canPresentPayment(order: OrderRecord, initialize = false) {
    if (!supplierFundingEnabled() || !isFundedTelecom(order)) return true;
    try {
      const { provider, cost, offer } = terms(order);
      return await fundingTransaction(async client => {
        const wallet = await lockWallet(client, provider);
        if (await available(client, provider, wallet) < 0n) return false;
        const match = `c.order_id=$1 AND c.provider=$3 AND c.cost_minor=$4 AND c.offer_ref=$5
          AND c.released_at IS NULL AND c.attempted_at IS NULL
          AND EXISTS (SELECT FROM public.orders o WHERE o.id=c.order_id AND o.payment_reference=$2 AND o.payment_provider='paystack'
            AND o.supplier_provider=c.provider AND o.status='pending_payment' AND o.payment_status='pending' AND o.paid_at IS NULL)`;
        const statement = initialize
          ? `UPDATE ${commitments} c SET payment_init_at=clock_timestamp() WHERE ${match} AND c.payment_init_at IS NULL`
          : `SELECT 1 FROM ${commitments} c WHERE ${match} AND c.payment_init_at IS NOT NULL`;
        return (await client.query(statement, [order.id, order.payment_reference, provider, cost, offer])).rowCount === 1;
      });
    } catch {
      return false;
    }
  }

  static async hasUnattemptedCommitment(order: OrderRecord) {
    try {
      const { provider, cost, offer } = terms(order);
      return (await db().query(`SELECT 1 FROM ${commitments} WHERE order_id=$1 AND provider=$2 AND cost_minor=$3 AND offer_ref=$4 AND attempted_at IS NULL`,
        [order.id, provider, cost, offer])).rowCount === 1;
    } catch {
      return false;
    }
  }

  static async releaseUnstarted(order: OrderRecord) {
    if (!supplierFundingEnabled() || !isFundedTelecom(order) || order.payment_provider !== 'paystack') return false;
    // Share the same row update with beginPayment. Once released, a delayed initializer cannot call Paystack.
    const result = await db().query(`UPDATE ${commitments} c SET released_at=clock_timestamp(),release_evidence='initialization_never_started'
      WHERE c.order_id=$1 AND c.payment_init_at IS NULL AND c.attempted_at IS NULL AND c.released_at IS NULL
        AND c.reserved_at < clock_timestamp() - interval '30 minutes'
        AND EXISTS (SELECT FROM public.orders o WHERE o.id=c.order_id AND o.payment_status<>'success' AND o.paid_at IS NULL
          AND o.supplier_order_id IS NULL AND o.submitted_at IS NULL AND o.status IN ('pending_payment','cancelled','expired','failed'))`, [order.id]);
    return result.rowCount === 1;
  }

  /** A terminal Paystack result matched to the exact order is required by the caller and rechecked under lock. */
  static async releaseUnpaid(order: OrderRecord, evidence: 'paystack_failed' | 'paystack_abandoned') {
    if (!supplierFundingEnabled() || !isFundedTelecom(order) || order.payment_provider !== 'paystack' || !order.supplier_provider) return;
    const provider = order.supplier_provider;
    await fundingTransaction(async client => {
      const wallet = await client.query(`SELECT 1 FROM ${wallets} WHERE provider=$1 AND currency='GHS' FOR UPDATE`, [provider]);
      if (!wallet.rowCount) return;
      // Lock the current order so a concurrent authoritative payment cannot be overwritten by a stale observation.
      const current = await client.query(`SELECT 1 FROM public.orders WHERE id=$1 AND payment_provider='paystack'
        AND payment_reference=$2 AND amount=$3 AND currency='GHS' AND payment_status<>'success' AND paid_at IS NULL
        AND supplier_order_id IS NULL AND submitted_at IS NULL AND status IN ('pending_payment','cancelled','expired','failed') FOR UPDATE`,
      [order.id, order.payment_reference, order.amount]);
      if (!current.rowCount) return;
      await client.query(`UPDATE ${commitments} SET released_at=clock_timestamp(),release_evidence=$3
        WHERE order_id=$1 AND provider=$2 AND attempted_at IS NULL AND released_at IS NULL`, [order.id, provider, evidence]);
    });
  }


  /** Existing payment verification records success, even when the browser has already closed checkout.
   * Promote only a funded checkout with no prior supplier attempt or operator resolution.
   */
  static async promoteLatePayment(order: OrderRecord) {
    if (!supplierFundingEnabled() || !isFundedTelecom(order) || order.payment_provider !== 'paystack' || !['cancelled','expired'].includes(order.status)) return order;
    try {
      return await fundingTransaction(async client=>{
        if((order.service_type==='data'||order.service_type==null)&&order.store_context==null&&order.marketplace_context==null&&
           !order.supplier_order_id){
          await lockAssistedRecipient(client,order.product_id,order.recipient_phone);
          const table=(await client.query("SELECT to_regclass('mysteryhub_operations.checkout_assistance') AS name")).rows[0]?.name;
          const reconciled=(await client.query(`SELECT 1 FROM admin_assisted_orders
            WHERE source='admin_external' AND snapshot->'reconciledPaymentAttempts' @> jsonb_build_array(jsonb_build_object('orderId',$1::text)) LIMIT 1`,[order.id])).rowCount;
          if(reconciled||table&&(await client.query(`SELECT 1 FROM mysteryhub_operations.checkout_assistance
             WHERE attempt_id=$1 AND order_id IS NOT NULL LIMIT 1`,[order.id])).rowCount){
            const held=await client.query<OrderRecord>(`UPDATE orders SET manual_review=true,updated_at=clock_timestamp(),
              admin_note=COALESCE(admin_note,'Late online payment received after an assisted order was authorized. Review both collections before any further action.')
              WHERE id=$1 AND payment_status='success' AND status IN ('cancelled','expired') RETURNING *`,[order.id]);
            return held.rows[0]||order;
          }
        }
        const result = await client.query<OrderRecord>(`UPDATE public.orders o SET status='paid',manual_review=false,
        failure_reason=NULL,updated_at=clock_timestamp()
        WHERE o.id=$1 AND o.payment_reference=$2 AND o.payment_provider='paystack' AND o.payment_status='success' AND o.paid_at IS NOT NULL
          AND o.status IN ('cancelled','expired') AND o.supplier_order_id IS NULL AND o.submitted_at IS NULL
          AND o.resolution_json IS NULL AND o.admin_note IS NULL
          AND o.failure_reason IN ('customer_closed_checkout','paystack_abandoned_reconciled','stale_pending_payment_expired',
            'payment_expired','supplier_funding_initialization_never_started')
          AND EXISTS (SELECT FROM ${commitments} c WHERE c.order_id=o.id AND c.provider=o.supplier_provider
            AND c.attempted_at IS NULL AND c.offer_ref=o.supplier_offer_ref
            AND c.cost_minor=CASE WHEN o.service_type='airtime' THEN o.face_value_minor ELSE o.supplier_cost_minor END)
        RETURNING o.*`, [order.id, order.payment_reference]);
        return result.rows[0] || order;
      });
    } catch {
      // The successful payment remains durable and visible for manual reconciliation.
      return order;
    }
  }

  static async lockForDelayedOrder(client: PoolClient, order: OrderRecord) {
    if (!supplierFundingEnabled()) throw new SupplierFundingUnavailable();
    const { provider, cost, offer } = terms(order);
    const wallet = await lockWallet(client, provider);
    const commitment = (await client.query<Commitment>(`SELECT * FROM ${commitments} WHERE order_id=$1 FOR UPDATE`,[order.id])).rows[0];
    if (!commitment || commitment.provider!==provider || Number(commitment.cost_minor)!==cost ||
        commitment.offer_ref!==offer || commitment.attempted_at || commitment.released_at ||
        await available(client,provider,wallet)<0n) throw new SupplierFundingUnavailable();
  }

  /** The last write before a chargeable request. The committed marker is never cleared, even on a timeout. */
  static async beginAttempt(order: OrderRecord, executionCost: number, executionOffer: string, options?: {client: PoolClient; manual: true}, exactTelecomPayment = false, beforeAttempt?: (client: PoolClient) => Promise<void>): Promise<boolean> {
    const { provider, cost, offer } = terms(order);
    if (cost !== executionCost || offer !== executionOffer) throw new SupplierFundingUnavailable();
    const begin = async (client: PoolClient) => {
      await beforeAttempt?.(client);
      const wallet = await lockWallet(client, provider);
      const commitment = (await client.query<Commitment>(`SELECT * FROM ${commitments} WHERE order_id=$1 FOR UPDATE`, [order.id])).rows[0];
      if (!commitment || commitment.provider !== provider || Number(commitment.cost_minor) !== cost || commitment.offer_ref !== offer) throw new SupplierFundingUnavailable();
      if (commitment.attempted_at) return false;
      const current = await client.query(`SELECT 1 FROM public.orders WHERE id=$1 AND supplier_provider=$2 AND currency='GHS'
        AND supplier_order_id IS NULL AND submitted_at IS NULL AND resolution_json IS NULL
        AND ((NOT $9::boolean AND status='queued' AND NOT COALESCE(manual_review,false))
          OR ($9 AND status='paid' AND payment_provider='admin_external' AND payment_status='recorded'
            AND failure_reason='delayed_manual_claimed')) AND supplier_offer_ref=$3
        AND CASE WHEN service_type='airtime' THEN face_value_minor ELSE supplier_cost_minor END=$4
        AND product_id=$5 AND network=$6 AND recipient_phone=$7 AND payment_reference=$8
        AND ((payment_status='success' AND paid_at IS NOT NULL) OR (payment_provider='complimentary' AND payment_status='not_required')
          OR (payment_provider='admin_external' AND payment_status='recorded')) FOR UPDATE`, [order.id, provider, offer, cost, order.product_id, order.network, order.recipient_phone, order.payment_reference, !!options]);
      if (!current.rowCount) return false;
      if (exactTelecomPayment && !await this.exactTelecomPayment(client,order)) return false;
      const released = !!commitment.released_at && !commitment.reacquired_at;
      if (await available(client, provider, wallet) < BigInt(released ? cost : 0)) throw new SupplierFundingUnavailable();
      await client.query(`UPDATE ${commitments} SET attempted_at=clock_timestamp(),attempt_balance_minor=$2,attempt_observed_at=$3,
        reacquired_at=CASE WHEN $4 THEN clock_timestamp() ELSE reacquired_at END WHERE order_id=$1`,
      [order.id, wallet.observed_minor, wallet.observed_at, released]);
      await client.query(`UPDATE public.orders SET manual_review=true,failure_reason='supplier_submission_uncertain',
        admin_note=COALESCE(admin_note,'Supplier request started. Reconcile original acceptance if the outcome is unavailable.'),updated_at=clock_timestamp()
        WHERE id=$1`, [order.id]);
      return true;
    };
    return options ? begin(options.client) : fundingTransaction(begin);
  }


  static async exactTelecomPayment(client: PoolClient, order: OrderRecord) {
    if (order.payment_provider==='paystack') {
      // Its canonical success is written by the existing server verification path.
      return Boolean(order.paid_at && order.payment_status==='success' && /^sk_live_/.test(process.env.PAYSTACK_SECRET_KEY?.trim()??'') &&
        ['mtn','telecel'].includes(order.network) && order.payment_reference.startsWith('MH_PAY_'+order.network.toUpperCase()+'_') &&
        /^MH_PAY_(MTN|TELECEL)_\d+_\d{6}$/.test(order.payment_reference));
    }
    if (order.payment_provider==='wallet') {
      return !!(await client.query(`SELECT 1 FROM public.finance_operations f
        JOIN public.finance_ledger l ON l.operation_id=f.id AND l.user_id=f.user_id
        WHERE f.user_id=$1 AND f.kind='purchase' AND f.state='completed' AND f.amount_minor=$3
          AND f.payload->>'orderId'=$2 AND f.payload->>'productId'=$4 AND f.payload->>'recipient'=$5
          AND f.payload->>'service'='data' AND l.bucket='wallet' AND l.delta_minor=-$3::bigint
        LIMIT 1`,[order.user_id,order.id,order.amount,order.product_id,order.recipient_phone])).rowCount;
    }
    if (order.payment_provider==='admin_external') {
      return !!(await client.query(`SELECT 1 FROM public.admin_assisted_orders a WHERE a.order_id=$1 AND a.source='admin_external'
        AND a.snapshot->>'externalReceivedMinor'=$2 AND a.snapshot->>'recipient'=$3
        AND a.snapshot->'product'->>'id'=$4 AND nullif(btrim(a.snapshot->>'externalReference'),'') IS NOT NULL`,
      [order.id,String(order.amount),order.recipient_phone,order.product_id])).rowCount;
    }
    return false;
  }

  /** Internal boundary for a qualified adapter with authenticated debit evidence AND read-after-debit wallet consistency.
   * SBH's currently qualified responses have neither guarantee, so no current supplier callback calls this function.
   */
  static async recordConfirmedDeduction(input: { orderId: string; provider: string; supplierOrderId: string; debitMinor: number; evidenceReference: string }) {
    if (!supplierFundingEnabled()) throw new SupplierFundingUnavailable();
    const { orderId, provider, supplierOrderId, debitMinor, evidenceReference } = input;
    if (!Number.isSafeInteger(debitMinor) || debitMinor <= 0 || !/^[-\w.:]{1,120}$/.test(evidenceReference) || !supplierOrderId) {
      throw new SupplierFundingUnavailable();
    }
    return fundingTransaction(async client => {
      await lockWallet(client, provider);
      const result = await client.query(`UPDATE ${commitments} c SET deduction_confirmed_at=clock_timestamp(),deduction_minor=$4,deduction_evidence=$5
        WHERE c.order_id=$1 AND c.provider=$2 AND c.attempted_at IS NOT NULL AND c.deduction_confirmed_at IS NULL AND $4=c.cost_minor
        AND EXISTS (SELECT FROM public.orders o WHERE o.id=c.order_id AND o.supplier_provider=c.provider AND o.supplier_order_id=$3)`,
      [orderId, provider, supplierOrderId, debitMinor, evidenceReference]);
      return result.rowCount === 1;
    });
  }

  static async holdUnattempted(order: OrderRecord): Promise<OrderRecord | null> {
    // The order lock is also held by beginAttempt. Its marker and review flag are written together.
    const result = await db().query<OrderRecord>(`UPDATE public.orders o SET
      status=CASE WHEN payment_status='success' THEN 'paid' ELSE status END,
      manual_review=true, failure_reason='supplier_funding_unavailable',
      admin_note=COALESCE(admin_note,'Supplier preflight or funding could not be confirmed. No supplier request was sent. Review the original payment and supplier funding.'),
      updated_at=clock_timestamp()
      WHERE o.id=$1 AND o.status='queued' AND o.supplier_order_id IS NULL AND o.submitted_at IS NULL
        AND NOT COALESCE(o.manual_review,false) AND o.resolution_json IS NULL
        AND NOT EXISTS (SELECT FROM ${commitments} c WHERE c.order_id=o.id AND c.attempted_at IS NOT NULL)
      RETURNING o.*`, [order.id]);
    return result.rows[0] || null;
  }

  static async claimClosedPayments(): Promise<OrderRecord[]> {
    if (!supplierFundingEnabled()) return [];
    // Reuse the existing payment reconciler. Browser-closed and expired attempts are
    // outside its normal queue. Back off unresolved verification and share work across instances.
    const result = await db().query<OrderRecord>(`WITH due AS (
      SELECT c.order_id FROM ${commitments} c JOIN public.orders o ON o.id=c.order_id
      WHERE o.payment_provider='paystack' AND o.payment_status<>'success' AND o.paid_at IS NULL
        AND o.status IN ('cancelled','expired','failed') AND c.attempted_at IS NULL AND c.released_at IS NULL
        AND c.payment_review_after <= clock_timestamp()
      ORDER BY c.payment_review_after,c.order_id LIMIT 10 FOR UPDATE OF c SKIP LOCKED
    ), claimed AS (
      UPDATE ${commitments} c SET payment_review_after=clock_timestamp() + interval '1 hour'
      FROM due WHERE c.order_id=due.order_id RETURNING c.order_id
    ) SELECT o.* FROM claimed JOIN public.orders o ON o.id=claimed.order_id`);
    return result.rows;
  }

  static async snapshot(client?: PoolClient): Promise<SupplierFundingOverview> {
    return this.readFunding(client, true);
  }

  // Developer capacity below applies its own (possibly stricter) reserve and itemises
  // the same exposure. Keep the unadjusted intermediate private to avoid double counting.
  private static async readFunding(client: PoolClient | undefined, includeDeveloper: boolean): Promise<SupplierFundingOverview> {
    if (!supplierFundingEnabled()) return { state: 'disabled', wallets: [] } as const;
    try {
      const result = await (client || db()).query(`SELECT w.provider,w.currency,w.reserve_minor::text,w.opening_exposure_minor::text,w.observed_minor::text,w.observed_at,
        COALESCE(w.observed_at > clock_timestamp()-$1 * interval '1 second',false) AS fresh,
        count(c.order_id)::text AS open_count,COALESCE(sum(c.cost_minor),0)::text AS committed_minor,
        count(*) FILTER (WHERE c.attempted_at IS NOT NULL AND c.deduction_confirmed_at IS NULL)::text AS deduction_unconfirmed_count,
        count(*) FILTER (WHERE c.reserved_at < clock_timestamp() - interval '1 day')::text AS aged_open_count,
        min(c.reserved_at) AS oldest_open_at
        FROM ${wallets} w LEFT JOIN ${commitments} c ON c.provider=w.provider AND c.currency=w.currency
          AND (c.released_at IS NULL OR c.reacquired_at IS NOT NULL)
          AND c.settled_observed_at IS NULL
        GROUP BY w.provider,w.currency ORDER BY w.provider`, [freshnessSeconds]);
      const rows: SupplierFundingOverview['wallets'] = result.rows.map(row => ({
        provider: row.provider as string, observedAt: row.observed_at ? new Date(row.observed_at).toISOString() : null, observedMinor: row.observed_minor as string | null,
        reserveMinor: row.reserve_minor as string, openingExposureMinor: row.opening_exposure_minor as string | null, committedMinor: row.committed_minor as string,
        availableMinor: row.fresh && row.observed_minor != null && row.opening_exposure_minor != null ? (BigInt(row.observed_minor) - BigInt(row.reserve_minor) - BigInt(row.opening_exposure_minor) - BigInt(row.committed_minor)).toString() : null,
        openCount: row.open_count as string, deductionUnconfirmedCount: row.deduction_unconfirmed_count as string,
        oldestOpenAt: row.oldest_open_at ? new Date(row.oldest_open_at).toISOString() : null,
        agedOpenCount: row.aged_open_count as string, observationFresh: row.fresh===true,
      }));
      const shared = rows.find(row => row.provider === 'telcogh');
      if (includeDeveloper && shared && shared.availableMinor !== null) {
        const reader = client || db();
        const installed = (await reader.query(
          "SELECT to_regclass('mysteryhub_developers.purchases') IS NOT NULL AS installed"
        )).rows[0].installed;
        if (installed) {
          // Use the same obligation window as the final wallet lock, including
          // submissions awaiting evidence and purchases settled since observation.
          const exposure = await developerExposure(reader, shared.observedAt);
          shared.developerCommittedMinor = exposure.missing ? null : exposure.total.toString();
          shared.availableMinor = exposure.missing ? null : (BigInt(shared.availableMinor) - exposure.total).toString();
        } else if (process.env.DEVELOPER_RESALE_APPROVED === 'true') {
          shared.availableMinor = null;
          shared.developerCommittedMinor = null;
        }
      }
      return { state: !rows.length ? 'awaiting_observation' : rows.some(row => row.openingExposureMinor == null) ? 'awaiting_qualification' : 'enforcing', wallets: rows } as const;
    } catch {
      return { state: 'unavailable', wallets: [] } as const;
    }
  }

}
