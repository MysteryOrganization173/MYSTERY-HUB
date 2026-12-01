import {getPool} from '../db/connection.js';
import {FinanceError} from '../db/financeStore.js';
import {canonicalGhanaPhone} from '../utils/phone.js';
import {OrdersStore} from '../db/ordersStore.js';
import {isMainTelecomOrder} from '../services/paymentScope.js';
import {assistedBuyer,assistedSmsStart} from './assistedEvidence.js';
import {arkeselConfig,signingFingerprint,senderBlocked} from './arkesel.js';
import {suppressed} from './policy.js';
import {smsInstalled} from './store.js';

export async function orderSmsVisibility(id:string) {
  if(!/^[A-Za-z0-9_-]{4,64}$/.test(id))throw new FinanceError('Order not found.',404);
  const order=await OrdersStore.findOrder(id);
  if(!order||order.id!==id||!isMainTelecomOrder(order)||order.service_type!=='data')
    throw new FinanceError('Order notification history is unavailable.',404);
  const db=getPool();
  if(!db||!await smsInstalled())return {messages:[],reason:'SMS storage is unavailable.'};
  const client=await db.connect();
  try {
    const messages=(await client.query(`SELECT id,context->>'templateId' AS stage,state,CASE WHEN redacted THEN NULL
      ELSE '•••'||right(recipient,3) END AS destination, provider_id IS NOT NULL AS "providerIdRecorded",
      provider_status AS "providerStatus",error_code AS "errorCode",created_at AS "createdAt",updated_at AS "updatedAt"
      FROM mysteryhub_sms.messages WHERE order_id=$1 AND purpose='transactional'
      ORDER BY created_at DESC,id DESC LIMIT 12`,[order.id])).rows;
    const config=arkeselConfig();
    const settings=(await client.query(`SELECT paused,auto_enabled,auto_types,cutoff,signing_fingerprint,
      balance->'_providerSender' AS sender_evidence FROM mysteryhub_sms.settings WHERE id=true`)).rows[0];
    let reason:string|null=null;
    if(order.payment_provider==='complimentary')reason='Complimentary orders do not qualify for automatic transactional updates.';
    else if(order.payment_provider==='admin_external'&&!assistedSmsStart())reason='Automatic SMS for assisted orders is disabled.';
    else if(!settings||!config.sendAllowed||!config.auto||!config.worker||settings.paused||!settings.auto_enabled||!settings.cutoff)
      reason='Automatic transactional SMS is paused or disabled.';
    else if(senderBlocked(settings.sender_evidence,config)||!config.sandbox&&settings.signing_fingerprint!==signingFingerprint(config))
      reason='Sender or callback verification is incomplete.';
    else if(+new Date(order.created_at)<+new Date(settings.cutoff))reason='Order predates the automatic SMS rollout.';
    else if(order.payment_provider==='admin_external'){
      const evidence=(await client.query('SELECT source,snapshot,created_at FROM admin_assisted_orders WHERE order_id=$1',[id])).rows[0];
      const buyer=assistedBuyer(order,evidence,'order_processing');
      if(!buyer)reason='Assisted payment, buyer permission or rollout evidence is missing.';
      else if(order.user_id&&canonicalGhanaPhone((await client.query(
        "SELECT phone FROM users WHERE id=$1 AND role='customer' AND status='active' AND NOT must_change_password",
        [order.user_id])).rows[0]?.phone)!==buyer.phone)
        reason='The current customer account no longer matches the authorized destination.';
      else if(config.testOnly&&!config.testNumbers.includes(buyer.phone))reason='Destination is outside the authorized SMS test list.';
      else if(await suppressed(client,buyer.phone,order.user_id,'transactional'))reason='The buyer has opted out or the destination is suppressed.';
    } else if(order.payment_status!=='success'||!order.paid_at)reason='Authoritative payment evidence is unavailable.';
    return {messages,reason,activeStages:settings?.auto_types??[],sandbox:config.sandbox};
  } finally { client.release(); }
}
