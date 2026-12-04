import {newPaystackPaymentsAllowed} from './operatingMode.js';
import {paymentPausedMessage} from '../../shared/operatingMode.js';
import { SupplierFundingStore } from '../db/supplierFundingStore.js';
/**
 * Server-Side Paystack Payment Service
 * All payment initializations and verification happen on the SERVER with PAYSTACK_SECRET_KEY.
 * The browser is NEVER trusted for transaction amounts or delivery approval.
 */

import crypto from 'node:crypto';
import { PAYMENT_UNAVAILABLE } from '../../shared/paymentAvailability.js';
import { afaPaystackEnabled, isAfaPaystackOrder, isManagedDataStoreOrder, isSharedMerchantOrder, managedDataStoreCheckoutEnabled, managedStoreIntentMatches } from './paymentScope.js';

export interface PaystackInitializeParams {
  email: string;
  amountPesewas: number;
  reference: string;
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
  channels?: string[];
}

export interface PaystackInitializeResult {
  definitiveFailure?: boolean;
  success: boolean;
  authorizationUrl?: string;
  accessCode?: string;
  reference: string;
  isSimulated?: boolean;
  error?: string;
}

export interface PaystackVerifyResult {
  transactionId?: number;
  isTestMode?: boolean;
  metadata?: Record<string, unknown>;
  reference?: string;
  isSimulated?: boolean;
  isVerified: boolean;
  status: 'success' | 'failed' | 'abandoned' | 'pending' | 'unknown';
  amountPesewas: number;
  currency: string;
  customerEmail?: string;
  gatewayResponse?: string;
  paidAt?: string;
  providerPaidAt?: string | null;
  providerDomain?: string;
  error?: string;
}

export class PaystackServerService {
  private static getSecretKey(): string {
    const raw = process.env.PAYSTACK_SECRET_KEY || '';
    return typeof raw === 'string' ? raw.trim() : '';
  }

  /**
   * Initializes a Paystack transaction from the server
   */
  static async initializeTransaction(params: PaystackInitializeParams): Promise<PaystackInitializeResult> {
    // Authorize the persisted checkout, never the caller's service label or Paystack metadata.
    const { OrdersStore } = await import('../db/ordersStore.js');
    const order = await OrdersStore.findOrder(params.reference);
    if (!order || !isSharedMerchantOrder(order) || order.payment_reference !== params.reference ||
        order.status !== 'pending_payment' || order.payment_status !== 'pending' || order.paid_at ||
        order.currency !== 'GHS' || order.customer_email !== params.email ||
        !Number.isSafeInteger(params.amountPesewas) || params.amountPesewas <= 0 || order.amount !== params.amountPesewas ||
        (params.metadata?.service_type !== undefined && params.metadata.service_type !== order.service_type) ||
        params.metadata?.purpose !== undefined) {
      return { success: false, reference: params.reference, definitiveFailure: true, error: PAYMENT_UNAVAILABLE.error };
    }
    if (!await SupplierFundingStore.canPresentPayment(order, true)) return { success: false, reference: params.reference, error: PAYMENT_UNAVAILABLE.error };
    return this.sendInitialization(params);
  }

  /** AFA initiation accepts an owned, exact pending registration once. Credentials and metadata stay server-side. */
  static async initializeAfaTransaction(reference:string,buyerId:string,callbackUrl:string):Promise<PaystackInitializeResult & {errorCode?:'AFA_REVIEW_REQUIRED'}> {
    const unavailable = { success:false, reference, definitiveFailure:true, error:PAYMENT_UNAVAILABLE.error };
    if (!afaPaystackEnabled()) return unavailable;
    const {OrdersStore}=await import('../db/ordersStore.js');
    const {FinanceStore}=await import('../db/financeStore.js');
    const {CommercialService}=await import('./commercialService.js');
    const {AfaService}=await import('./afaService.js');
    const {AfaStore}=await import('../db/afaStore.js');
    const pending = (o:Awaited<ReturnType<typeof OrdersStore.findOrder>>) => o && isAfaPaystackOrder(o) &&
      o.user_id===buyerId && o.payment_reference===reference && o.status==='pending_payment' &&
      o.payment_status==='pending' && !o.paid_at && !o.supplier_order_id && o.currency==='GHS' &&
      o.commercial_context?.afaCostConfirmed===true && o.commercial_context.paidMinor===o.amount &&
      Number.isSafeInteger(o.amount) && o.amount>0 && !!o.customer_email;
    const original=await OrdersStore.findOrder(reference);
    if (!original || !pending(original) || !original.supplier_cost_minor) return unavailable;
    if (!(await AfaService.publicConfig()).available || !await AfaService.coversCost(original.supplier_cost_minor,true)) return unavailable;
    const result = await FinanceStore.transaction(buyerId,async tx=>{
      const key=AfaStore.paymentInitializationKey(original.id);
      if (await tx.find(key)) return {state:'claimed' as const};
      const price=await CommercialService.afaPrice(tx), cost=await CommercialService.afaCheckoutCost(tx);
      const order=tx.client?(await tx.client.query<typeof original>('SELECT * FROM orders WHERE id=$1 FOR UPDATE',[original.id])).rows[0]:
        await OrdersStore.findOrder(original.id);
      if (!order || !pending(order) || !await AfaStore.hasPendingRegistration(order.id,order.recipient_phone,tx.client)) return {state:'blocked' as const};
      if (!price || price.totalMinor!==order.amount || price.pricingRevision!==order.commercial_context!.pricingRevision ||
          cost!==original.supplier_cost_minor || cost!==order.supplier_cost_minor || cost===null || cost>order.amount)
        return {state:'changed' as const};
      const attempt=await tx.create('direct_checkout',key,order.amount,{orderId:order.id,productId:order.product_id,reference},'initializing');
      return {state:'ready' as const,order,key,attemptId:attempt.id};
    });
    if (result.state==='claimed') return {...unavailable,definitiveFailure:false};
    if (result.state==='changed') return {...unavailable,errorCode:'AFA_REVIEW_REQUIRED'};
    if (result.state!=='ready') return unavailable;
    const {order}=result;
    if (!afaPaystackEnabled()) return unavailable;
    const payment=await this.sendInitialization({email:order.customer_email!,amountPesewas:order.amount,reference,callbackUrl,
      metadata:{public_reference:order.public_reference,service_type:'afa',product_id:'afa-registration'}});
    const ready=payment.success && payment.reference===reference && !!payment.accessCode && !!payment.authorizationUrl;
    await FinanceStore.transaction(buyerId,async tx=>{
      const current=await tx.find(result.key);
      if (current?.id!==result.attemptId || current.state!=='initializing') return;
      await tx.update(current,ready?'pending':!payment.success&&payment.definitiveFailure?'failed':'initialization_uncertain',current.payload);
    });
    return payment.success && !ready ? {...unavailable,definitiveFailure:false} : payment;
  }
  /** Only the managed checkout service can initialize its newly committed intent on this path. */
  static async initializeManagedDataStoreTransaction(reference: string, key: string): Promise<PaystackInitializeResult> {
    const unavailable = { success: false, reference, definitiveFailure: true, error: PAYMENT_UNAVAILABLE.error };
    if (!managedDataStoreCheckoutEnabled()) return unavailable;
    const { OrdersStore } = await import('../db/ordersStore.js');
    const order = await OrdersStore.findOrder(reference);
    if (!order || order.payment_reference !== reference || !isManagedDataStoreOrder(order) ||
        order.status !== 'pending_payment' || order.payment_status !== 'pending' || order.paid_at ||
        order.supplier_order_id || !order.customer_email) return unavailable;

    const store = order.store_context!;
    const { WebsiteStore } = await import('../db/websiteStore.js');
    const { FinanceStore } = await import('../db/financeStore.js');
    const site = await WebsiteStore.findPublishedSiteById(store.siteId);
    if (site?.template_id !== 'tmpl-data-reseller' || site.user_id !== store.ownerId) return unavailable;
    const {AuthStore}=await import('../db/authStore.js');
    if ((await AuthStore.findUserById(store.ownerId))?.status!=='active') return unavailable;
    const intent = await FinanceStore.read(store.ownerId, tx => tx.find(key));
    if (!intent || intent.state !== 'initializing' || !managedStoreIntentMatches(order,intent)) return unavailable;

    if (!await SupplierFundingStore.canPresentPayment(order, true)) return { ...unavailable, definitiveFailure: false };
    return this.sendInitialization({
      reference, email: order.customer_email, amountPesewas: order.amount,
      metadata: { purpose: 'website_store_order', store_id: site.id, order_id: order.id, product_id: order.product_id },
    });
  }

  private static async sendInitialization(params: PaystackInitializeParams): Promise<PaystackInitializeResult> {
    if (!newPaystackPaymentsAllowed()) return { success:false,reference:params.reference,error:paymentPausedMessage,definitiveFailure:true };
    const secretKey = this.getSecretKey();
    const isProd = process.env.NODE_ENV === 'production';

    // In production, require PAYSTACK_SECRET_KEY
    if (!secretKey) {
      if (isProd) {
        console.error('CRITICAL: PAYSTACK_SECRET_KEY is missing in production environment!');
        return {
          success: false,
          reference: params.reference,
          error: 'Payment initialization failed. Server payment configuration is incomplete.',
        };
      } else {
        console.warn('PAYSTACK_SECRET_KEY not set in development mode. Returning server dev access code.');
        return {
          success: true,
          authorizationUrl: `https://checkout.paystack.com/dev_access_${params.reference}`,
          accessCode: `dev_access_${params.reference}`,
          reference: params.reference,
          isSimulated: true,
        };
      }
    }

    try {
      const response = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: params.email,
          amount: params.amountPesewas,
          currency: 'GHS',
          reference: params.reference,
          callback_url: params.callbackUrl,
          metadata: params.metadata,
          ...(params.channels ? { channels: params.channels } : {}),
        }),
      });

      const data = (await response.json()) as {
        status: boolean;
        message?: string;
        data?: {
          authorization_url: string;
          access_code: string;
          reference: string;
        };
      };

      if (!response.ok || !data.status || !data.data) {
        console.error('Paystack API Initialization Error:', data);
        return {
          success: false,
          reference: params.reference,
          // Timeout, conflict and rate-limit responses remain uncertain.
          definitiveFailure: [400,401,403,404,422].includes(response.status),
          error: data.message || 'Unable to initialize transaction with Paystack.',
        };
      }

      return {
        success: true,
        authorizationUrl: data.data.authorization_url,
        accessCode: data.data.access_code,
        reference: data.data.reference,
      };
    } catch (err) {
      console.error('Paystack Network Exception:', err);
      return {
        success: false,
        reference: params.reference,
        error: 'Network error communicating with payment provider.',
      };
    }
  }

  /**
   * Verifies a Paystack transaction directly with Paystack API
   */
  static async verifyTransaction(reference: string, timeoutMs?:number): Promise<PaystackVerifyResult> {
    const secretKey = this.getSecretKey();
    const isProd = process.env.NODE_ENV === 'production';

    if (!secretKey) {
      if (isProd) {
        return {
          isVerified: false,
          status: 'unknown',
          amountPesewas: 0,
          currency: 'GHS',
          error: 'PAYSTACK_SECRET_KEY missing in production.',
        };
      } else {
        // Development sandbox simulation
        return {
          isVerified: true,
          status: 'success',
          reference,
          isSimulated: true,
          amountPesewas: 0, // Checked against saved order in verify route
          currency: 'GHS',
          gatewayResponse: 'Simulated dev payment verified',
          paidAt: new Date().toISOString(),
        };
      }
    }

    try {
      const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
        method: 'GET',
        ...(timeoutMs?{signal:AbortSignal.timeout(timeoutMs)}:{}),
        headers: {
          Authorization: `Bearer ${secretKey}`,
        },
      });

      const json = (await response.json()) as {
        status: boolean;
        message?: string;
        data?: {
          id?: number;
          domain?: string;
          status: string;
          amount: number;
          currency: string;
          customer?: { email: string };
          gateway_response?: string;
          paid_at?: string;
          reference?: string;
          metadata?: Record<string, unknown>;
        };
      };

      if (!response.ok || !json.status || !json.data) {
        return {
          isVerified: false,
          status: 'failed',
          amountPesewas: 0,
          currency: 'GHS',
          error: json.message || 'Verification failed on Paystack API.',
        };
      }

      const tx = json.data;
      const isSuccess = tx.status === 'success';

      return {
        isVerified: isSuccess,
        isTestMode: secretKey.startsWith('sk_test_') || tx.domain==='test',
        transactionId: tx.id,
        reference: tx.reference,
        metadata: tx.metadata,
        status: isSuccess ? 'success' : (tx.status as PaystackVerifyResult['status']),
        amountPesewas: tx.amount,
        currency: tx.currency,
        customerEmail: tx.customer?.email,
        gatewayResponse: tx.gateway_response,
        providerPaidAt: tx.paid_at ?? null,
        providerDomain: json.status === true && secretKey.startsWith('sk_live_') ? tx.domain : undefined,
        paidAt: tx.paid_at || new Date().toISOString(),
      };
    } catch (err) {
      console.error('Paystack Verification Exception:', err);
      return {
        isVerified: false,
        status: 'unknown',
        amountPesewas: 0,
        currency: 'GHS',
        error: 'Network error verifying payment.',
      };
    }
  }

  /** Refund evidence only. This never grants successful-payment or dispatch eligibility.
   * Paystack transitions refunded transactions to reversed; ordinary verifyTransaction
   * must continue requiring success. https://paystack.com/docs/payments/refunds/#refund-status
   */
  static async fetchRefundTransaction(reference:string):Promise<{transactionId:number;reference:string;amountPesewas:number;currency:string;domain:string;status:string}> {
    const key=this.getSecretKey();
    if(!key.startsWith('sk_live_'))throw new Error('Live refund transaction verification is not configured.');
    const response=await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,{
      method:'GET',headers:{Authorization:`Bearer ${key}`},signal:AbortSignal.timeout(12000),
    });
    const json=await response.json() as {status?:unknown;data?:Record<string,unknown>};
    const data=json?.data;
    if(!response.ok||json?.status!==true||!data||!Number.isSafeInteger(data.id)||(data.id as number)<=0||
       typeof data.reference!=='string'||!data.reference||!Number.isSafeInteger(data.amount)||(data.amount as number)<=0||
       typeof data.currency!=='string'||!data.currency||typeof data.domain!=='string'||
       typeof data.status!=='string'||!data.status.trim())throw new Error('Paystack returned incomplete refund transaction evidence.');
    // Deliberately no isVerified flag, simulation, payment authorization or customer PII.
    return {transactionId:data.id as number,reference:data.reference,amountPesewas:data.amount as number,
      currency:data.currency,domain:data.domain,status:data.status.trim().toLowerCase()};
  }

  /** Read-only reconciliation of a refund already initiated outside Mystery Hub. Never simulates success. */
  static async fetchRefund(id:string):Promise<{id:string;transactionId:number;amountMinor:number;currency:string;status:string;domain:string;refundedAt:string|null}> {
    if(!/^[1-9][0-9]{0,18}$/.test(id))throw new Error('Enter a valid Paystack refund ID.');
    const key=this.getSecretKey();if(!key||key.startsWith('sk_test_'))throw new Error('Live refund verification is not configured.');
    const response=await fetch(`https://api.paystack.co/refund/${encodeURIComponent(id)}`,{headers:{Authorization:`Bearer ${key}`},signal:AbortSignal.timeout(12000)});
    const json=await response.json() as any;const data=json.data;
    if(!response.ok||json.status!==true||!data)throw new Error('Paystack refund verification is unavailable.');
    const tx=typeof data.transaction==='object'?data.transaction?.id:data.transaction;
    if(!['pending','processing','processed','failed','needs-attention'].includes(data.status))throw new Error('Unconfirmed Paystack refund state.');
    if(String(data.id)!==id||!Number.isSafeInteger(tx)||tx<=0||!Number.isSafeInteger(data.amount)||data.amount<=0)throw new Error('Paystack returned incomplete refund evidence.');
    return {id:String(data.id),transactionId:tx,amountMinor:data.amount,currency:data.currency,status:data.status,domain:data.domain,refundedAt:typeof data.refunded_at==='string'?data.refunded_at:null};
  }

  /**
   * Verifies Paystack HMAC SHA512 Webhook Signature using PAYSTACK_SECRET_KEY
   */
  static verifyWebhookSignature(rawBodyBuffer: Buffer | string, signatureHeader: string): boolean {
    const secretKey = this.getSecretKey();
    if (!secretKey || !signatureHeader) {
      return false;
    }

    try {
      const hash = crypto
        .createHmac('sha512', secretKey)
        .update(rawBodyBuffer)
        .digest('hex');

      return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(signatureHeader));
    } catch (err) {
      console.error('Webhook signature check exception:', err);
      return false;
    }
  }
}
