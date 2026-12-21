export interface PaidOrderAlert {
  reference: string;
  reason: 'supplier_uncertain' | 'refund_exception' | 'fulfilment_failed' | 'flagged';
  updatedAt: string;
}

export interface PaidOrderAlerts {
  checkedAt: string;
  total: number;
  staffUnread?: number | null;
  assistance?: AssistanceAttention | null;
  orders: PaidOrderAlert[];
}

export interface AssistanceAttention {
  requests: {reference: string; state: 'new' | 'follow_up'; createdAt: string}[];
  hasMore: boolean;
}
