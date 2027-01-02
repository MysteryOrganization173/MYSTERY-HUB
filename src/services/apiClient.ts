import { sharedMerchantCheckoutAvailable } from '../../shared/paymentAvailability';
import {campaignCheckoutFields} from '../utils/campaignTracking';
/**
 * Frontend API Client Service
 * Connects React frontend with the Express backend endpoints.
 * Supports independent deployment (Netlify frontend + Render/Cloud backend via VITE_API_BASE_URL).
 */

import { readCheckoutFailure } from '../../shared/checkoutFailure';
import type { WebsiteDeletionBlockerView, WebsiteDeletionCheckView } from '../utils/websiteDeletion';
import { SafePublicOrderDetails, AuthenticatedCustomerOrderDetails, AdminOrderDetails } from '../../server/types/orders';
import { SafeUserProfile, WaitlistChannel, AuthSessionResponse, WaitlistRecord, UserStatus } from '../../server/types/auth';
import { MarketplaceProduct } from '../types';

export interface AdminMarketplaceMetrics {
  needsReview?: number; physical?: number; digital?: number; service?: number; newInquiries?: number;
  total: number;
  published: number;
  drafts: number;
  featured: number;
  archived: number;
}

const rawBaseUrl =
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE_URL) ||
  (typeof process !== 'undefined' && process.env && process.env.VITE_API_BASE_URL) ||
  '';
export const API_BASE_URL = typeof rawBaseUrl === 'string' ? rawBaseUrl.replace(/\/$/, '') : '';

export interface InitializePaymentRequest {
  mashupTotalMinor?:number;
  mashupConfirmed?:boolean;
  supplierFundingRequestId?: string;
  requestId?:string;
  expectedTotalMinor?:number;
  expectedRegularMinor?:number;
  expectedStandardMinor?:number;
  pricingRevision?:string;
  promotionRevision?:string;
  productId: string;
  recipientPhone: string;
  customerEmail?: string;
  customerName?: string;
  serviceType?: 'data' | 'airtime' | 'instant_bundle';
  network?: string;
  amount?: number;
}

export interface InitializeMarketplacePaymentRequest extends Omit<InitializePaymentRequest, 'serviceType' | 'recipientPhone'> {
  serviceType: 'marketplace';
  phone: string;
  customerEmail: string;
  productSlug?: string;
  variantId?: string;
  fulfilmentMethod: NonNullable<MarketplaceProduct['fulfilmentMode']>;
  fulfilmentIdentifier?: string;
  pickupLocationId?: string;
  deliveryCity?: string;
  deliveryArea?: string;
  deliveryLandmark?: string;
  deliveryNote?: string;
}

export interface PublicInstantBundle {
  /** Explicit catalogue evidence only; not recipient approval or delivery assurance. */
  recipientAlternative?: boolean;
  productKey: string;
  packageId: string;
  name: string;
  network: 'mtn' | 'telecel' | 'airteltigo';
  dataAmount: string;
  validity: string;
  isFlexi: boolean;
  minAmountGhc?: number;
  maxAmountGhc?: number;
  retailPriceGhc: number;
  retailPricePesewas: number;
  paymentProcessingFeeGhc?: number;
  paymentProcessingFeePesewas?: number;
  estimatedTotalGhc?: number;
  estimatedTotalPesewas?: number;
  networkReferencePriceGhc?: number;
  savingsOnProductGhc?: number;
  availability: 'in_stock' | 'out_of_stock';
  category?: string;
  description?: string;
}

export interface InstantBundlesCatalogResponse {
  success: boolean;
  available: boolean;
  reason?: string;
  products: PublicInstantBundle[];
}

export interface InitializePaymentResponse {
  success: boolean;
  orderRef: string;
  reference: string;
  accessCode?: string;
  authorizationUrl?: string;
  amountGhc: number;
  faceValueGhc?: number;
  serviceFeeGhc?: number;
  amountPesewas: number;
  currency: 'GHS';
  isSimulated?: boolean;
  error?: string;
}

export interface VerifyPaymentResponse {
  verified: boolean;
  order: SafePublicOrderDetails;
  message?: string;
  error?: string;
}

export interface ApiError extends Error {
  checkout?: import('../../shared/checkoutFailure').CheckoutFailureDetails|null;
  status?: number;
  code?: string;
  existingOrderReference?: string;
  existingOrderStatus?: string;
}

export interface LookupOrderResponse {
  success: boolean;
  order: SafePublicOrderDetails;
  error?: string;
}

export interface RegisterRequest {
  phone?:string;
  email?:string;
  name: string;
  identifier: string;
  password: string;
  rememberMe?: boolean;
  referralCode?: string;
  visitorKey?: string;
  landingPath?: string;
}

export interface LoginRequest {
  identifier: string;
  password: string;
  rememberMe?: boolean;
}

export interface JoinWaitlistRequest {
  serviceKey: string;
  serviceTitle: string;
  channel: WaitlistChannel;
  contact: string;
  sourcePage?: string;
}

export interface JoinWaitlistResponse {
  success: boolean;
  alreadyJoined: boolean;
  message: string;
  record: {
    id: string;
    serviceKey: string;
    serviceTitle: string;
    channel: string;
    status: string;
    createdAt: string;
  };
  error?: string;
}

export async function initializePaymentOnServer(
  req: (InitializePaymentRequest | InitializeMarketplacePaymentRequest) & { referralCode?: string; visitorKey?: string },
  sessionToken?: string | null,
  timeoutMs = 35000
): Promise<InitializePaymentResponse> {
  const url = `${API_BASE_URL}/api/payments/initialize`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (sessionToken) {
    headers['Authorization'] = `Bearer ${sessionToken}`;
  }

  const visitorKey =
    req.visitorKey ||
    (typeof window !== 'undefined'
      ? localStorage.getItem('mh_visitor_key') || sessionStorage.getItem('mh_visitor_key')
      : undefined);
  const referralCode =
    req.referralCode ||
    (typeof window !== 'undefined'
      ? sessionStorage.getItem('mh_referral_code') || localStorage.getItem('mh_referral_code')
      : undefined);

  if (visitorKey) {
    headers['x-visitor-key'] = visitorKey;
  }

  const payload = {
    ...req,
    ...campaignCheckoutFields(req.requestId),
    visitorKey: visitorKey || undefined,
    referralCode: referralCode || undefined,
  };

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await res.json();
    if(controller.signal.aborted)throw new DOMException('Checkout deadline exceeded.','AbortError');
    if (!res.ok) {
      const error: ApiError = new Error(data.message || data.error || 'Failed to initialize payment transaction.');
      error.code = data.code;
      error.existingOrderReference = data.existingOrderReference;
      error.existingOrderStatus = data.existingOrderStatus;
      error.checkout = readCheckoutFailure(data.checkout);
      throw error;
    }

    return data;
  } catch (err: unknown) {
    clearTimeout(timeoutHandle);
    if (err instanceof Error && err.name === 'AbortError') {
      const timeoutError: ApiError = new Error('The checkout result is not confirmed. An order may already exist. Check the existing attempt before paying again.');
      timeoutError.code = 'CHECKOUT_TIMEOUT';
      throw timeoutError;
    }
    throw err;
  } finally {clearTimeout(timeoutHandle);}
}

export async function verifyPaymentOnServer(reference: string): Promise<VerifyPaymentResponse> {
  const url = `${API_BASE_URL}/api/payments/verify/${encodeURIComponent(reference)}`;
  const res = await fetch(url, { method: 'GET' });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to verify payment with server.');
  }

  return data;
}

export interface CancelPaymentResponse {
  success: boolean;
  cancelled: boolean;
  alreadyPaid: boolean;
  order?: SafePublicOrderDetails;
  error?: string;
}

export async function cancelPaymentOnServer(orderRef: string): Promise<CancelPaymentResponse> {
  const url = `${API_BASE_URL}/api/payments/cancel`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderRef }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to cancel payment.');
  }

  return data;
}

export async function lookupOrderOnServer(reference: string): Promise<LookupOrderResponse> {
  const url = `${API_BASE_URL}/api/orders/lookup/${encodeURIComponent(reference)}`;
  const res = await fetch(url, { method: 'GET' });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Order lookup failed.');
  }

  return data;
}

// ==========================================
// REAL SERVER AUTHENTICATION CLIENT METHODS
// ==========================================

export async function registerOnServer(req: RegisterRequest): Promise<AuthSessionResponse> {
  const url = `${API_BASE_URL}/api/auth/register`;
  const visitorKey =
    req.visitorKey ||
    (typeof window !== 'undefined'
      ? localStorage.getItem('mh_visitor_key') || sessionStorage.getItem('mh_visitor_key')
      : undefined);
  const referralCode =
    req.referralCode ||
    (typeof window !== 'undefined'
      ? sessionStorage.getItem('mh_referral_code') || localStorage.getItem('mh_referral_code')
      : undefined);

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (visitorKey) {
    headers['x-visitor-key'] = visitorKey;
  }

  const payload = {
    ...req,
    visitorKey: visitorKey || undefined,
    referralCode: referralCode || undefined,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(data.error || 'Registration failed.'), { status: res.status, code: data.code });
  }

  return data;
}

function loginBrowserId() {
  try {
    const key = 'mysteryhub.login-browser';
    const existing = localStorage.getItem(key);
    if (existing && /^[a-f0-9-]{36}$/i.test(existing)) return existing;
    const browserId = globalThis.crypto.randomUUID();
    localStorage.setItem(key, browserId);
    return browserId;
  } catch {
    return undefined;
  }
}

export async function loginOnServer(req: LoginRequest): Promise<AuthSessionResponse> {
  const url = `${API_BASE_URL}/api/auth/login`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...req, browserId: loginBrowserId() }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Login failed.');
  }

  return data;
}

export async function getMeOnServer(token: string): Promise<{ success: boolean; user: SafeUserProfile }> {
  const url = `${API_BASE_URL}/api/auth/me`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  const data = await res.json();
  if (!res.ok) {
    throw Object.assign(new Error(data.error || 'Failed to authenticate session.'), { status: res.status, code: data.code });
  }

  return data;
}

/**
 * 3.4.1 Smart Buy Again: what one of the signed-in customer's own orders can be bought as today. Read-only; it never
 * creates an order or a payment. Another customer's order answers 404.
 */
export async function getReorderOnServer(token: string, reference: string, signal?: AbortSignal): Promise<import('../../server/services/reorderService').ReorderAnswer> {
  const response = await fetch(`${API_BASE_URL}/api/account/orders/${encodeURIComponent(reference)}/reorder`, {
    method: 'GET', cache: 'no-store', signal, headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.reorder) {
    if (response.status === 401) window.dispatchEvent(new CustomEvent('mystery-auth-invalid', { detail: { token } }));
    throw Object.assign(new Error(data?.error || 'We couldn’t check this order right now.'), { status: response.status });
  }
  return data.reorder;
}

export async function getAccountOrdersOnServer(
  token: string,
  limit?: number
): Promise<{ success: boolean; orders: AuthenticatedCustomerOrderDetails[] }> {
  const query = limit ? `?limit=${limit}` : '';
  const url = `${API_BASE_URL}/api/account/orders${query}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to fetch account orders.');
  }

  return data;
}

export async function logoutOnServer(token?: string | null): Promise<void> {
  if (!token) return;
  try {
    const url = `${API_BASE_URL}/api/auth/logout`;
    await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
      },
    });
  } catch (err) {
    console.warn('Logout request error:', err);
  }
}

// ==========================================
// REAL WAITLIST CLIENT METHODS
// ==========================================

export async function joinWaitlistOnServer(
  req: JoinWaitlistRequest,
  sessionToken?: string | null
): Promise<JoinWaitlistResponse> {
  const url = `${API_BASE_URL}/api/waitlist/join`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (sessionToken) {
    headers['Authorization'] = `Bearer ${sessionToken}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(req),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to submit waitlist registration.');
  }

  return data;
}

export async function getMyOrdersOnServer(token: string): Promise<{ success: boolean; orders: AuthenticatedCustomerOrderDetails[] }> {
  const url = `${API_BASE_URL}/api/orders/my-orders`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Failed to fetch customer orders.');
  }

  return data;
}

// ==========================================
// ADMIN V1 API CLIENT METHODS
// ==========================================

export interface AdminOverviewMetrics {
  today: {
    ordersCount: number;
    revenueMinor: number;
    revenueGhc: number;
    deliveredCount: number;
    processingCount: number;
    attentionCount: number;
  };
  last7Days: {
    ordersCount: number;
    revenueMinor: number;
    revenueGhc: number;
    dataOrdersCount: number;
    airtimeOrdersCount: number;
  };
  allTime: {
    ordersCount: number;
    revenueMinor: number;
    revenueGhc: number;
    supplierCostMinor: number;
    supplierCostGhc: number;
    estimatedGrossMarginGhc: number | null;
    manualReviewPendingCount: number;
    unresolvedPaidCount?:number;
    totalCustomers: number;
    totalWaitlist: number;
    pendingWaitlist: number;
  };
  supplier: {
    status: 'connected' | 'unconfigured' | 'error';
    balanceGhc: number | null;
    isLowBalance: boolean;
    fulfilmentEnabled: boolean;
  };
  waitlistGrouped: {
    serviceCounts: Record<string, number>;
    channelCounts: Record<string, number>;
    totalPending: number;
    totalAll: number;
  };
}

export interface AdminOrdersResponse {
  success: boolean;
  orders: AdminOrderDetails[];
  pagination: {
    total: number;
    totalPages: number;
    page: number;
    limit: number;
  };
}

export interface AdminWaitlistResponse {
  success: boolean;
  entries: WaitlistRecord[];
  stats: {
    serviceCounts: Record<string, number>;
    channelCounts: Record<string, number>;
    totalPending: number;
    totalAll: number;
  };
  pagination: {
    total: number;
    totalPages: number;
    page: number;
    limit: number;
  };
}

export interface AdminCustomerProfile extends SafeUserProfile {
  lastObservedActivityAt?:string|null;
  orderCount: number;
  totalSpentGhc: number;
}

export interface AdminUsersResponse {
  success: boolean;
  users: AdminCustomerProfile[];
  pagination: {
    total: number;
    totalPages: number;
    page: number;
    limit: number;
  };
}

export interface AdminSystemStatus {
  environment: string;
  nodeVersion: string;
  uptimeSeconds: number;
  components: {
    afa?: {available:boolean;status:string;message:string};
    apiServer: { status: string; label: string };
    database: { status: string; type: string };
    paystack: { status: string; mode: string; currency: string };
    successBizHub: {
      status: string;
      walletBalanceGhc: number | null;
      isLowBalance: boolean;
      lowBalanceThresholdGhc: number;
    };
    geminiAi: { status: string; model: string };
    fulfilmentPipeline: { status: string; autoDispatch: boolean; uncertainSubmissionCount?: number };
  };
}

export async function getAdminSalesReliabilityOnServer(token:string):Promise<import('../../shared/salesReliability').SalesReliabilityView>{
  const res=await fetch(`${API_BASE_URL}/api/admin/sales-reliability`,{headers:{Authorization:`Bearer ${token}`},cache:'no-store'});
  const body=await res.json();
  if(!res.ok||!body.success||!body.data)throw Error('Checkout reliability evidence could not be loaded.');
  return body.data;
}

export async function getAdminOverviewOnServer(token: string): Promise<{ success: boolean; metrics: AdminOverviewMetrics }> {
  const url = `${API_BASE_URL}/api/admin/overview?readOnly=true`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load admin overview.');
  return data;
}

export async function getAdminOrdersOnServer(
  token: string,
  params: Record<string, string | number | boolean | undefined> = {}
): Promise<AdminOrdersResponse> {
  const searchParams = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') searchParams.set(key, String(val));
  }
  searchParams.set('readOnly','true');
  const url = `${API_BASE_URL}/api/admin/orders?${searchParams.toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to search orders.');
  return data;
}

export async function getAdminOrderOnServer(token: string, reference: string): Promise<{ success: boolean; order: AdminOrderDetails }> {
  const url = `${API_BASE_URL}/api/admin/orders/${encodeURIComponent(reference)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch order.');
  return data;
}

export async function refreshAdminOrderOnServer(token: string, reference: string): Promise<{ success: boolean; order: AdminOrderDetails; message: string }> {
  const url = `${API_BASE_URL}/api/admin/orders/${encodeURIComponent(reference)}/refresh`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to refresh supplier status.');
  return data;
}

export async function updateAdminOrderReviewOnServer(
  token: string,
  reference: string,
  body: { manualReview?: boolean; adminNote?: string | null }
): Promise<{ success: boolean; order: AdminOrderDetails; message: string }> {
  const url = `${API_BASE_URL}/api/admin/orders/${encodeURIComponent(reference)}/review`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update order review details.');
  return data;
}

export async function updateAdminOrderStatusOnServer(
  token: string,
  reference: string,
  body: { status?: string; marketplaceStatus?: string; adminNote?: string }
): Promise<{ success: boolean; order: AdminOrderDetails; message: string }> {
  const url = `${API_BASE_URL}/api/admin/orders/${encodeURIComponent(reference)}/status`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update order status.');
  return data;
}

/** A Creative Studio brief. Resolves only when the server has stored it (201 new, or 200 for a retried copy). */
export class CreativeBriefRequestError extends Error {
  constructor(message: string, public field?: string, public retryable = true) { super(message); }
}
export async function submitCreativeBrief(payload: import('../../shared/creativeStudio').CreativeBriefInput): Promise<{ reference: string; receivedAt: string; service: string }> {
  let res: Response;
  try {
    // A stalled phone connection must not leave the button on "Sending…": stop after 20 seconds. Retrying is safe
    // because the same brief keeps its request id.
    res = await fetch(`${API_BASE_URL}/api/creative-studio/enquiries`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new CreativeBriefRequestError('We could not reach Mystery Hub. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success || typeof data.reference !== 'string') {
    throw new CreativeBriefRequestError(data.error || 'We could not save your brief just now. Please try again.', data.field, res.status !== 400);
  }
  return { reference: data.reference, receivedAt: data.receivedAt, service: data.service };
}

export async function submitMarketplaceInquiry(payload: {
  productId: string;
  productName: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  inquiryType?: string;
  message?: string;
  budget?: string;
}): Promise<{ success: boolean; message: string }> {
  const url = `${API_BASE_URL}/api/marketplace/inquiries`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to submit inquiry.');
  return data;
}

export async function closeAdminTestOrderOnServer(
  token: string,
  reference: string,
  options: { confirmPaidTestOrder?: boolean; reason?: string } = {}
): Promise<{ success: boolean; order: AdminOrderDetails; message: string }> {
  const url = `${API_BASE_URL}/api/admin/orders/${encodeURIComponent(reference)}/close-test-order`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(options),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to close test order.');
  return data;
}

export async function getAdminWaitlistOnServer(
  token: string,
  params: Record<string, string | number | undefined> = {}
): Promise<AdminWaitlistResponse> {
  const searchParams = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') searchParams.set(key, String(val));
  }
  const url = `${API_BASE_URL}/api/admin/waitlist?${searchParams.toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load waitlist registrations.');
  return data;
}

export async function updateAdminWaitlistOnServer(
  token: string,
  id: string,
  body: { status: string; adminNote?: string }
): Promise<{ success: boolean; entry: WaitlistRecord; message: string }> {
  const url = `${API_BASE_URL}/api/admin/waitlist/${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update waitlist entry.');
  return data;
}

export async function downloadAdminWaitlistCsvOnServer(
  token: string,
  params: Record<string, string | number | undefined> = {}
): Promise<Blob> {
  const searchParams = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') searchParams.set(key, String(val));
  }
  const url = `${API_BASE_URL}/api/admin/waitlist-export?${searchParams.toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error('Failed to export waitlist CSV');
  return res.blob();
}

export async function getAdminUsersOnServer(
  token: string,
  params: Record<string, string | number | undefined> = {}
): Promise<AdminUsersResponse> {
  const searchParams = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== '') searchParams.set(key, String(val));
  }
  const url = `${API_BASE_URL}/api/admin/users?${searchParams.toString()}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to list customer accounts.');
  return data;
}

export async function getAdminUserDetailsOnServer(
  token: string,
  userId: string
): Promise<{ success: boolean; user: AdminCustomerProfile; orders: AdminOrderDetails[]; waitlist: WaitlistRecord[]; earn: import('../../server/types/adminEarn').EarnCustomerSummary | null }> {
  const url = `${API_BASE_URL}/api/admin/users/${encodeURIComponent(userId)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to retrieve customer details.');
  return data;
}

export async function updateAdminUserStatusOnServer(
  token: string,
  userId: string,
  status: UserStatus
): Promise<{ success: boolean; user: SafeUserProfile; message: string }> {
  const url = `${API_BASE_URL}/api/admin/users/${encodeURIComponent(userId)}/status`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ status }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update user account status.');
  return data;
}

export async function getAdminSystemOnServer(token: string): Promise<{ success: boolean; system: AdminSystemStatus }> {
  const url = `${API_BASE_URL}/api/admin/system`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to check system status.');
  return data;
}

export interface InstantFlexiQuote {
  success: boolean;
  error?: string;
  amountGhc?: number;
  retailPriceGhc?: number;
  paymentProcessingFeeGhc?: number;
  totalGhc?: number;
  totalPesewas?: number;
}

/** Server price for a typed Flexi amount; read-only, uses the same rule as payment initialization. */
export async function getInstantFlexiQuote(productKey: string, amountGhc: number, timeoutMs = 15000): Promise<InstantFlexiQuote> {
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE_URL}/api/instant-bundles/${encodeURIComponent(productKey)}/quote?amount=${encodeURIComponent(String(amountGhc))}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) return { success: false, error: data.error || 'We could not confirm the price right now.' };
    return data;
  } catch {
    return { success: false, error: 'We could not confirm the price. Check your connection and try again. Nothing has been charged.' };
  } finally {
    clearTimeout(timeoutHandle);
  }
}

/**
 * Public Instant Bundles Catalogue Discovery
 * Fetches live sellable Instant Bundles with server-calculated retail prices.
 */
export async function getInstantBundlesOnServer(timeoutMs = 15000): Promise<InstantBundlesCatalogResponse> {
  const url = `${API_BASE_URL}/api/instant-bundles`;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error("Unavailable");
    const data = await res.json();
    return data;
  } catch (err: unknown) {
    return {
      success: false,
      available: false,
      reason:
        err instanceof Error && err.name === 'AbortError'
          ? 'Instant bundle catalogue request timed out. Please try again.'
          : 'Unable to connect to Instant Bundles service.',
      products: [],
    };
  } finally {
    clearTimeout(timeoutHandle);
  }
}

// ==========================================
// PUBLIC MARKETPLACE CATALOG CLIENT METHODS
// ==========================================

function publicMarketplaceAvailability(product: MarketplaceProduct): MarketplaceProduct {
  return sharedMerchantCheckoutAvailable('marketplace') ? product : { ...product, purchaseEnabled:false, referralRewardGhc:0 };
}

export async function getPublicMarketplaceProducts(params?: {
  category?: string;
  search?: string;
  featured?: boolean;
}): Promise<{ success: boolean; products: MarketplaceProduct[]; error?: string }> {
  const query = new URLSearchParams();
  if (params?.category && params.category !== 'all') query.set('category', params.category);
  if (params?.search) query.set('search', params.search);
  if (params?.featured !== undefined) query.set('featured', String(params.featured));

  const url = `${API_BASE_URL}/api/marketplace/products${query.toString() ? `?${query.toString()}` : ''}`;
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to fetch marketplace products');
    return { ...data, products: (data.products || []).map(publicMarketplaceAvailability) };
  } catch (err) {
    console.error('getPublicMarketplaceProducts error:', err);
    return {
      success: false,
      products: [],
      error: err instanceof Error ? err.message : 'Unable to load marketplace products.',
    };
  }
}

export async function getPublicMarketplaceProductBySlug(slug: string): Promise<{
  success: boolean;
  product?: MarketplaceProduct;
  error?: string;
}> {
  const url = `${API_BASE_URL}/api/marketplace/products/${encodeURIComponent(slug)}`;
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to fetch product');
    return { ...data, product: data.product ? publicMarketplaceAvailability(data.product) : undefined };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Product not found.',
    };
  }
}

// ==========================================
// ADMIN MARKETPLACE MANAGEMENT CLIENT METHODS
// ==========================================

export async function getAdminMarketplaceProducts(
  token: string,
  params?: { category?: string; status?: string; search?: string; productKind?: string }
): Promise<{ success: boolean; products: MarketplaceProduct[]; metrics: AdminMarketplaceMetrics }> {
  const query = new URLSearchParams();
  if (params?.category && params.category !== 'all') query.set('category', params.category);
  if (params?.status && params.status !== 'all') query.set('status', params.status);
  if (params?.search) query.set('search', params.search);
  if (params?.productKind) query.set('productKind',params.productKind);

  const url = `${API_BASE_URL}/api/admin/marketplace/products${query.toString() ? `?${query.toString()}` : ''}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to fetch admin marketplace products.');
  return data;
}

export async function createAdminMarketplaceProduct(
  token: string,
  payload: Record<string, unknown>
): Promise<{ success: boolean; product: MarketplaceProduct; message?: string }> {
  const url = `${API_BASE_URL}/api/admin/marketplace/products`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to create product.');
  return data;
}

export async function updateAdminMarketplaceProduct(
  token: string,
  id: string,
  payload: Record<string, unknown>
): Promise<{ success: boolean; product: MarketplaceProduct; message?: string }> {
  const url = `${API_BASE_URL}/api/admin/marketplace/products/${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to update product.');
  return data;
}

export async function publishAdminMarketplaceProduct(
  token: string,
  id: string,
  confirmWarnings = false
): Promise<{ success: boolean; product: MarketplaceProduct; message?: string }> {
  const url = `${API_BASE_URL}/api/admin/marketplace/products/${encodeURIComponent(id)}/publish`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type':'application/json' },
    body: JSON.stringify({confirmWarnings}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to publish product.');
  return data;
}

export async function unpublishAdminMarketplaceProduct(
  token: string,
  id: string
): Promise<{ success: boolean; product: MarketplaceProduct; message?: string }> {
  const url = `${API_BASE_URL}/api/admin/marketplace/products/${encodeURIComponent(id)}/unpublish`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to unpublish product.');
  return data;
}

export async function featureAdminMarketplaceProduct(
  token: string,
  id: string
): Promise<{ success: boolean; product: MarketplaceProduct; message?: string }> {
  const url = `${API_BASE_URL}/api/admin/marketplace/products/${encodeURIComponent(id)}/feature`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to feature product.');
  return data;
}

export async function unfeatureAdminMarketplaceProduct(
  token: string,
  id: string
): Promise<{ success: boolean; product: MarketplaceProduct; message?: string }> {
  const url = `${API_BASE_URL}/api/admin/marketplace/products/${encodeURIComponent(id)}/unfeature`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to unfeature product.');
  return data;
}

export async function archiveAdminMarketplaceProduct(
  token: string,
  id: string
): Promise<{ success: boolean; product: MarketplaceProduct; message?: string }> {
  const url = `${API_BASE_URL}/api/admin/marketplace/products/${encodeURIComponent(id)}/archive`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to archive product.');
  return data;
}

export async function importMarketplaceProductWithAi(
  token: string,
  advertText: string
): Promise<{
  success: boolean;
  extraction: import('../../server/services/marketplaceAiImporter').MarketplaceAiExtractionResult;
  message?: string;
}> {
  const url = `${API_BASE_URL}/api/admin/marketplace/ai-import`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ advertText }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to parse supplier advert with AI.');
  return data;
}

// ==========================================
// WEBSITE BUILDER CLIENT METHODS
// ==========================================

import type {
  WebsiteSiteRecord,
  PublicWebsiteSite,
  SiteContent,
  SiteSettings,
} from '../types/index.js';

export async function createWebsiteOnServer(
  token: string,
  input: {
    templateId: string;
    name?: string;
    content?: Partial<SiteContent>;
    settings?: Partial<SiteSettings>;
  }
): Promise<{ success: boolean; site: WebsiteSiteRecord; alreadyExists?: boolean }> {
  const url = `${API_BASE_URL}/api/websites`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to create website project.');
  return data;
}

export async function getMyWebsitesOnServer(
  token: string
): Promise<{ success: boolean; sites: WebsiteSiteRecord[] }> {
  const url = `${API_BASE_URL}/api/websites/mine`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load your websites.');
  return data;
}

export async function getWebsiteByIdOnServer(
  token: string,
  id: string
): Promise<{ success: boolean; site: WebsiteSiteRecord }> {
  const url = `${API_BASE_URL}/api/websites/${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await res.json().catch(() => ({}));
  // The status lets the editor tell "not yours" (403), "deleted" (404) and "signed out" (401) apart.
  if (!res.ok) throw Object.assign(new Error(data.error || 'Failed to load website project.'), { status: res.status });
  return data;
}

export async function updateWebsiteOnServer(
  token: string,
  id: string,
  input: {
    expectedUpdatedAt?: string;
    name?: string;
    content?: Partial<SiteContent>;
    settings?: Partial<SiteSettings>;
  }
): Promise<{ success: boolean; site: WebsiteSiteRecord }> {
  const url = `${API_BASE_URL}/api/websites/${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(input),
  });

  const data = await res.json().catch(() => ({}));
  // Another tab or phone saved a newer draft: the editor asks which version to keep instead of failing.
  if (res.status === 409 && /changed/i.test(data.error || '')) throw new WebsiteSaveConflict(data.error);
  if (!res.ok) throw new Error(data.error || 'Failed to save website changes.');
  return data;
}
export class WebsiteSaveConflict extends Error {}

export async function publishWebsiteOnServer(
  token: string,
  id: string,
  expectedUpdatedAt?: string
): Promise<{ success: boolean; site: WebsiteSiteRecord; publicUrl: string }> {
  const url = `${API_BASE_URL}/api/websites/${encodeURIComponent(id)}/publish`;
  const res = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({expectedUpdatedAt}),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to publish website.');
  return data;
}

export async function unpublishWebsiteOnServer(
  token: string,
  id: string,
  expectedUpdatedAt?: string
): Promise<{ success: boolean; site: WebsiteSiteRecord }> {
  const url = `${API_BASE_URL}/api/websites/${encodeURIComponent(id)}/unpublish`;
  const res = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({expectedUpdatedAt}),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to unpublish website.');
  return data;
}

export async function getPublicSiteBySlug(
  slug: string
): Promise<{ success: boolean; site: PublicWebsiteSite }> {
  const url = `${API_BASE_URL}/api/public/sites/${encodeURIComponent(slug)}`;
  const res = await fetch(url, { method: 'GET' });

  const data = await res.json();
  if (res.status === 410 && data.closed) throw new PublicSiteClosed(data.error, data.orderTracking?.siteId || null);
  if (!res.ok) throw new Error(data.error || 'Website not found.');
  return data;
}
/** A deleted website. Only its order tracking stays available, under the same address. */
export class PublicSiteClosed extends Error {
  constructor(message: string, public trackingSiteId: string | null) { super(message || 'This website is no longer available.'); }
}

export class WebsiteDeletionBlocked extends Error {
  constructor(message: string, public blockers: WebsiteDeletionBlockerView[]) { super(message); }
}
/** Read-only: what deleting would remove and anything that must settle first. */
export async function getWebsiteDeletionCheck(token: string, id: string): Promise<WebsiteDeletionCheckView> {
  const res = await fetch(`${API_BASE_URL}/api/websites/${encodeURIComponent(id)}/deletion-check`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not check this website. Try again.');
  return data;
}
/** Safe to retry: a website that is already deleted returns success. */
export async function deleteWebsiteOnServer(
  token: string,
  id: string,
  confirmation: string
): Promise<{ success: boolean; alreadyDeleted?: boolean; message?: string }> {
  const url = `${API_BASE_URL}/api/websites/${encodeURIComponent(id)}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ confirmation }),
  });

  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && Array.isArray(data.blockers)) throw new WebsiteDeletionBlocked(data.error, data.blockers);
  if (!res.ok) throw new Error(data.error || 'Failed to delete website.');
  return data;
}

import type { WebsiteAsset, WebsiteUploadIntent } from '../config/websiteMedia';
import type { WebsiteAnalyticsInput, WebsiteAdminSummary, AdminWebsiteInspection } from '../config/websiteAnalytics';
/** Uses the same API base/session contract as the existing website methods. */
async function websiteFreeRequest<T>(path: string, token?: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/api/${path}`, { method, headers: { 'Content-Type':'application/json', ...(token ? { Authorization:`Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body:JSON.stringify(body) }), signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) { const error: ApiError = new Error(data.error || 'Website service is unavailable. Please retry.'); error.status=response.status; throw error; }
  return data;
}
const assetPath = (siteId: string) => `websites/${encodeURIComponent(siteId)}/assets`;
export function listWebsiteAssets(token: string, siteId: string) { return websiteFreeRequest<{success:true;assets:WebsiteAsset[];configured:boolean;limits:{maxAssets:number;maxBytes:number}}>(assetPath(siteId),token); }
export function requestWebsiteUpload(token: string, siteId: string, file: File) { return websiteFreeRequest<{success:true;intent:WebsiteUploadIntent}>(`${assetPath(siteId)}/upload-intent`,token,'POST',{filename:file.name,mime:file.type,bytes:file.size}); }
export function finalizeWebsiteUpload(token: string, siteId: string, assetId: string, signal?: AbortSignal) { return websiteFreeRequest<{success:true;asset:WebsiteAsset}>(`${assetPath(siteId)}/${encodeURIComponent(assetId)}/finalize`,token,'POST',{},signal); }
export function deleteWebsiteAsset(token: string, siteId: string, assetId: string) { return websiteFreeRequest<{success:true;cleanupPending:boolean}>(`${assetPath(siteId)}/${encodeURIComponent(assetId)}`,token,'DELETE'); }
/** Direct signed binary upload. Only progress is trusted; the server independently inspects the resource. */
export function uploadWebsiteImage(intent: WebsiteUploadIntent, file: File, onProgress: (percent:number)=>void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve,reject) => {
    if (!/^https:\/\/api\.cloudinary\.com\/v1_1\/[a-zA-Z0-9_-]+\/image\/upload$/.test(intent.uploadUrl)) { reject(new Error('Invalid image upload destination.')); return; }
    const request = new XMLHttpRequest();
    const abort=()=>request.abort();
    if(signal.aborted) { reject(new Error('Upload cancelled.')); return; }
    signal.addEventListener('abort',abort,{once:true});
    const finish=(error?:Error)=>{signal.removeEventListener('abort',abort);error ? reject(error) : resolve();};
    request.open('POST',intent.uploadUrl); request.timeout=120_000;
    request.upload.onprogress=event=>{if(event.lengthComputable)onProgress(Math.round(event.loaded/event.total*100));};
    request.onerror=()=>finish(new Error('Upload connection lost. Please try again.'));
    request.ontimeout=()=>finish(new Error('Image upload timed out. Please try again.'));
    request.onabort=()=>finish(new Error('Upload cancelled.'));
    request.onload=()=>finish(request.status>=200 && request.status<300 ? undefined : new Error('The image provider rejected this upload. Use a JPEG, PNG or WebP within the size limit.'));
    const data=new FormData(); data.append('file',file); data.append('api_key',intent.apiKey); data.append('signature',intent.signature);
    for(const [key,value] of Object.entries(intent.parameters)) data.append(key,value);
    request.send(data);
  });
}
export function changeWebsiteTemplate(token: string, id: string, targetTemplateId: string, expectedUpdatedAt: string) { return websiteFreeRequest<{success:true;site:WebsiteSiteRecord}>(`websites/${encodeURIComponent(id)}/change-template`,token,'POST',{targetTemplateId,confirmed:true,expectedUpdatedAt}); }
export function recordWebsiteAnalytics(input: WebsiteAnalyticsInput, token?: string) { return websiteFreeRequest<{success:true}>('websites/analytics',token,'POST',input); }
export function getAdminWebsiteSummary(token: string, filters: {range:string;search?:string;status?:string;template?:string;offset?:number;activation?:string}, signal?:AbortSignal) { return websiteFreeRequest<WebsiteAdminSummary>(`admin/website-builder?${new URLSearchParams(Object.entries(filters).filter(([key,value])=>key!=='activation'||Boolean(value)).map(([key,value])=>[key,String(value)]))}`,token,'GET',undefined,signal); }
export async function getAdminWebsiteEngagement(token:string,id:string,signal?:AbortSignal){
  const result=await websiteFreeRequest<{success:boolean;engagement:import('../config/websiteAnalytics').AdminWebsiteEngagement}>(`admin/website-builder/${encodeURIComponent(id)}/engagement`,token,'GET',undefined,signal);
  const data=result.engagement,validDate=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value));
  if(!data||!validDate(data.since)||!validDate(data.through)||Date.parse(data.since)>Date.parse(data.through)||
    !['views','approximateBrowsers','whatsappClicks','callClicks','emailClicks'].every(key=>Number.isSafeInteger((data as any)[key])&&(data as any)[key]>=0)||
    !(data.lastObservedAt===null||validDate(data.lastObservedAt)))throw Error('Public engagement response could not be verified. Please retry.');
  return data;
}
export async function getAdminWebsiteInspection(token:string,id:string,signal?:AbortSignal){
  const result=await websiteFreeRequest<{success:true;site:AdminWebsiteInspection}>(`admin/website-builder/${encodeURIComponent(id)}`,token,'GET',undefined,signal);
  if(result.site?.id!==id)throw Error('Website inspection could not be verified. Please retry.');
  return result.site;
}
export function getAdminUltraEnquiries(token: string, search: string, offset: number,filter='') {
  return websiteFreeRequest<{success:true; enquiries:import('../../server/db/websiteUltraStore').UltraEnquiryRecord[]; total:number; limit:number; offset:number}>(`admin/websites/ultra-enquiries?${new URLSearchParams({search,offset:String(offset),limit:'25',filter})}`, token);
}
export function getAdminUltraEnquiry(token: string, reference: string) {
  return websiteFreeRequest<{success:true; enquiry:import('../../server/db/websiteUltraStore').UltraEnquiryRecord}>(`admin/websites/ultra-enquiries/${encodeURIComponent(reference)}`, token);
}
export function forceUnpublishWebsite(token: string, id: string, confirmation: string) { return websiteFreeRequest<{success:true}>(`admin/website-builder/${encodeURIComponent(id)}/force-unpublish`,token,'POST',{confirmation}); }

// ==========================================
// MYSTERY EARN: REFERRAL API CLIENT
// ==========================================

export interface ReferralCaptureRequest {
  code: string;
  captureId?: string;
  visitorKey?: string | null;
  landingPath?: string | null;
}

export interface ReferralCaptureResponse {
  success: boolean;
  valid: boolean;
  clickRecorded: boolean;
  attributionRecorded: boolean;
  code?: string;
  referrerUserId?: string;
  reason?: string;
  error?: string;
}

export interface ReferralSummaryResponse {
  success: boolean;
  summary: {
    code: string;
    shareUrl: string;
    isEnabled: boolean;
    clicksCount: number;
    rawClicksCount: number;
    uniqueVisitorsCount: number;
    referredCustomersCount: number;
    networkLevel1Count?: number;
    networkLevel2Count?: number;
    networkLevel3Count?: number;
    networkTotalCount?: number;
    pendingRewardsMinor: number;
    pendingRewardsGhc: number;
    approvedRewardsMinor: number;
    approvedRewardsGhc: number;
    totalRewardsMinor: number;
    totalRewardsGhc: number;
  };
  error?: string;
}

export interface RewardLedgerItem {
  reward_stage?: 'standard' | 'acquisition' | 'recurring';
  id: string;
  service_type: 'data' | 'airtime' | 'instant_bundle' | 'marketplace' | 'website_builder' | 'manual_adjustment';
  network_level?: number;
  level_label?: string;
  amount_minor: number;
  amount_ghc: number;
  currency: 'GHS';
  status: 'pending' | 'approved' | 'rejected' | 'reversed';
  reason: string;
  created_at: string;
  approved_at: string | null;
  reversed_at: string | null;
}

export interface RewardLedgerResponse {
  success: boolean;
  ledger: RewardLedgerItem[];
  error?: string;
}

export interface PublicRewardRule {
  purchase_stage?: 'any' | 'acquisition' | 'recurring';
  id: string;
  service_type: string;
  product_key: string | null;
  network: string | null;
  reward_type: 'fixed_minor' | 'percent_bps';
  reward_minor: number | null;
  reward_percent_bps: number | null;
  enabled: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
}

export interface RewardRulesResponse {
  success: boolean;
  rules: PublicRewardRule[];
  /** Optional for compatibility with servers deployed before effective-policy disclosure. */
  dataPolicy?: import('../../shared/publicReferralPolicy').PublicDataReferralPolicy;
  error?: string;
}

/**
 * Dispatches non-blocking referral code capture on visitor arrival
 */
export async function captureReferralOnServer(
  payload: ReferralCaptureRequest,
  token?: string
): Promise<ReferralCaptureResponse> {
  const url = `${API_BASE_URL}/api/referrals/capture`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (payload.visitorKey) {
    headers['x-visitor-key'] = payload.visitorKey;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  if (!res.ok) {
    return {
      success: false,
      valid: false,
      clickRecorded: false,
      attributionRecorded: false,
      error: data.error || 'Failed to capture referral',
    };
  }
  return data;
}

/**
 * Loads authenticated user's lifetime referral profile, statistics, and rewards
 */
export async function getMyReferralSummary(token: string): Promise<ReferralSummaryResponse> {
  const url = `${API_BASE_URL}/api/referrals/summary`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load referral summary.');
  return data;
}

/**
 * Loads authenticated user's immutable reward ledger entries
 */
export async function getMyRewardLedger(
  token: string,
  limit = 50
): Promise<RewardLedgerResponse> {
  const url = `${API_BASE_URL}/api/referrals/ledger?limit=${encodeURIComponent(limit)}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load reward ledger.');
  return data;
}

/**
 * Loads active reward opportunities and transparent rules
 */
export async function getActiveRewardRules(): Promise<RewardRulesResponse> {
  const url = `${API_BASE_URL}/api/referrals/rules`;
  const res = await fetch(url, { method: 'GET' });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to load reward rules.');
  return data;
}

// Admin Mystery Earn: server-derived metrics and bounded read-only inspection.
export type { EarnOverview, EarnReferrer, EarnDetail, EarnLedgerRow, EarnCustomerSummary } from '../../server/types/adminEarn';
export type AdminEarnRule = ReturnType<typeof import('../../server/services/adminEarnControls').describeAdminRule>;
export type AdminEarnPolicy = Awaited<ReturnType<typeof import('../../server/services/adminEarnControls').recommendedPolicyStatus>>;
export async function adminEarnRequest<T>(token: string, path: string, params: Record<string,string|number|boolean|undefined> = {}, payload?: unknown, method = 'GET', signal?: AbortSignal): Promise<T> {
  const search = new URLSearchParams(); for (const [key,value] of Object.entries(params)) if(value!==undefined&&value!=='')search.set(key,String(value));
  const response = await fetch(`${API_BASE_URL}/api/admin/referrals/${path}?${search}`, {method,signal,
    headers:{Authorization:`Bearer ${token}`,...(payload!==undefined?{'Content-Type':'application/json'}:{})},
    ...(payload!==undefined?{body:JSON.stringify(payload)}:{})});
  const result=await response.json(); if(!response.ok)throw new Error(result.error||'Mystery Earn request failed.'); return result;
}

export interface ProfileUpdateRequest { name?: string; email?: string | null; phone?: string | null; currentPassword?: string; }
async function accountRequest<T>(token: string, path: string, method: string, body: unknown): Promise<T> {
  const response = await fetch(API_BASE_URL + '/api/' + path, { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new CustomEvent('mystery-auth-invalid', { detail: { token } }));
    if (data.code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new Event('mystery-auth-refresh'));
    throw Object.assign(new Error(data.error || 'Account action failed.'), { status: response.status, code: data.code });
  }
  return data;
}
export const changePasswordOnServer = (token: string, body: { currentPassword?: string; newPassword: string }) => accountRequest<AuthSessionResponse>(token, 'auth/change-password', 'POST', body);
export const updateProfileOnServer = (token: string, body: ProfileUpdateRequest) => accountRequest<{ success: boolean; user: SafeUserProfile }>(token, 'auth/profile', 'PATCH', body);
export const revokeOwnSessionsOnServer = (token: string) => accountRequest<{ success: boolean }>(token, 'auth/logout-all', 'POST', {});
/** 3.4.1: remember (or, with null, forget) the receipt email. Separate from the sign-in email; no password needed. */
export const saveReceiptEmailOnServer = (token: string, email: string | null) => accountRequest<{ success: boolean; user: SafeUserProfile }>(token, 'auth/receipt-email', 'PUT', { email });
export const resetAdminCustomerPassword = (token: string, id: string) => accountRequest<{ success: boolean; temporaryPassword: string; user: SafeUserProfile }>(token, 'admin/users/' + encodeURIComponent(id) + '/reset-password', 'POST', { confirm: true });
export const revokeAdminCustomerSessions = (token: string, id: string) => accountRequest<{ success: boolean }>(token, 'admin/users/' + encodeURIComponent(id) + '/revoke-sessions', 'POST', { confirm: true });
export const updateAdminCustomerProfile = (token: string, id: string, body: ProfileUpdateRequest) => accountRequest<{ success: boolean; user: SafeUserProfile }>(token, 'admin/users/' + encodeURIComponent(id) + '/profile', 'PATCH', body);

/** Admin-only order-linked customer remedy; no refund creation occurs in the browser. */
export async function adminOrderResolution(token:string,reference:string,body?:Record<string,unknown>):Promise<{success:boolean;order:import('../../server/types/orders').AdminOrderDetails;history:import('../../server/types/orderResolution').OrderResolutionEvent[];message?:string}>{
 const response=await fetch(`${API_BASE_URL}/api/admin/orders/${encodeURIComponent(reference)}/resolution`,{method:body?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json();if(!response.ok)throw Object.assign(new Error(data.error||'Order resolution unavailable.'),{status:response.status});return data;
}
