export type AssistedSource='complimentary'|'admin_external';
export interface AssistedProduct {id:string;name:string;network:'mtn'|'telecel'|'airteltigo';size:string;retailMinor:number;supplierCostMinor:number;offerRef:string;pricingRevision:string}
export interface AssistedQuote {id:string;actorId:string;product:AssistedProduct;source:AssistedSource;customerId:string|null;customerName:string|null;customerPhone:string;customerEmail:string;recipient:string;reason:string;externalReference:string|null;assistanceReference?:string;transactionalSms?:true;externalReceivedMinor?:number;discountMinor?:number;promotionRevision?:string;reconciledPaymentAttempts?:ReconciledAssistedPayment[];expiresAt:string;createdAt:string}
export interface AssistedDecision {order_id:string;quote_id:string;actor_id:string;source:AssistedSource;request_id:string;input_hash:string;snapshot:AssistedQuote;created_at:string}

export interface AssistedCollectionStatus { configured:boolean; revision:string; }
export interface AssistedCheck { product:AssistedProduct; totalMinor:number; discountMinor:number; expiresAt:string; paymentInstructions:string|null; }

export interface ReconciledAssistedPayment {orderId:string;reference:string;amountMinor:number;currency:string;transactionId:number;status:'failed'|'abandoned';checkedAt:string}
