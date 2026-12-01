import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {FinanceStore, FinanceError} from '../db/financeStore.js';
import {defaultDirectRoutePolicy, isDirectRoutePolicy, type DirectRoutePolicy} from '../../shared/directRoutePolicy.js';

const key = 'direct-supplier-routing-v1';
export async function directRoutePolicy(client?: PoolClient, lock = false): Promise<DirectRoutePolicy> {
  if (client && lock) await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('direct-supplier-routing-v1',0))");
  const value = client ? (await client.query('SELECT value FROM finance_config WHERE id=$1',[key])).rows[0]?.value : await FinanceStore.readConfig(key);
  if (value === undefined || value === null) return defaultDirectRoutePolicy();
  if (!isDirectRoutePolicy(value)) throw new FinanceError('Supplier routing settings need review.',503);
  return value;
}
export async function saveDirectRoutePolicy(actor: string, input: Record<string,unknown>) {
  const p = input.policy;
  if (input.confirmed !== true || !isDirectRoutePolicy(p)) throw new FinanceError('Review the supplier preferences and confirm the cost bounds.');
  // Persist only the validated policy fields. No provider credentials, activation or product mappings are accepted.
  const normalized = defaultDirectRoutePolicy();
  for (const n of ['mtn','telecel'] as const) normalized.networks[n] = {preferred:p.networks[n].preferred,paused:[...p.networks[n].paused].sort()};
  for (const m of ['wallet','paystack'] as const) {
    const fee = p.costs[m];
    normalized.costs[m] = fee ? {bps:fee.bps,fixedMinor:fee.fixedMinor} : null;
  }
  normalized.revision = randomUUID();
  return FinanceStore.transaction(actor, async tx => {
    if (tx.client) await tx.client.query("SELECT pg_advisory_xact_lock(hashtextextended('direct-supplier-routing-v1',0))");
    const current = await directRoutePolicy(tx.client);
    if (p.revision !== current.revision) throw new FinanceError('The routing policy changed. Refresh before saving.',409);
    await tx.saveConfig(key, normalized);
    await tx.audit(actor,'direct_supplier_policy_changed',key,{previous:current,next:normalized});
    return normalized;
  });
}
