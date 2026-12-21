export const assistanceReasons = ['payment_unavailable','payment_status','verification_required','verification_unavailable','checkout_failed','requested'] as const;
export const assistanceReferencePattern = /^MH-HELP-[A-Z0-9]{16}$/;
export type AssistanceReason = typeof assistanceReasons[number];
export type AssistanceState = 'new' | 'follow_up' | 'resolved' | 'closed' | 'expired';
export const assistanceReasonText: Record<AssistanceReason,string> = {
  payment_unavailable:'Online checkout is temporarily unavailable.',
  payment_status:'I need help checking a payment or checkout attempt. Please check its status before requesting another payment.',
  verification_required:'The selected recipient may need additional verification for this bundle.',
  verification_unavailable:'The recipient check could not be completed.',
  checkout_failed:'I had difficulty completing checkout.',
  requested:'I would like help ordering this bundle.',
};

export interface AssistanceRequest {
  reference:string;
  productId:string;
  network:string;
  bundle:string;
  recipient:string;
  customerId:string|null;
  minor:number;
  revision:string;
  promotion:string|null;
  reason:AssistanceReason;
  state:AssistanceState;
  attemptId:string|null;
  orderId:string|null;
  createdAt:string;
  attemptReference?:string|null;
  resultReference?:string|null;
  customerName?:string|null;
  currentPrice?:boolean;
  originalNeverStarted?:boolean;
}
export interface AssistanceSaved {
  reference:string;
  minor:number;
  promotion:string|null;
  current:boolean;
  orderReference:string|null;
}
