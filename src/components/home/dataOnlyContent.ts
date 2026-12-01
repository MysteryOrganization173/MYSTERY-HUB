import type { ReactNode } from 'react';
import type { HelpFaq } from '../../data/helpFaqs';
import { HELP_CATEGORIES } from '../../data/helpFaqs';
import type { AuthenticatedCustomerOrderDetails } from '../../../server/types/orders';
import type { NetworkId } from '../../types';

/**
 * Emergency Data-only storefront: the words and shared props its homepages use, for the ordinary pages and the
 * seasonal ones alike. Facts only (no prices, no promises): every price comes from the server catalogue and every
 * payment rule from the server's operating status.
 */

/** Help answers that stay true while the public scope is Data only (no Wallet, Earn, Website Builder or Mystery AI). */
const FAQ_IDS = ['tracking', 'delayed', 'wrong-number', 'refunds'];
const ALL = HELP_CATEGORIES.flatMap(category => category.questions);
const PAUSED_FAQ: HelpFaq = {
  id: 'payments-paused',
  question: 'Can I buy a bundle right now?',
  answer: 'New payments are temporarily unavailable. You can still browse bundles and their current prices, follow an existing order with its reference and contact support about a previous purchase. Nothing is charged while payments are paused.',
};
export function dataOnlyFaqs(purchasesOpen: boolean): HelpFaq[] {
  const faqs = FAQ_IDS.map(id => ALL.find(question => question.id === id)).filter((faq): faq is HelpFaq => Boolean(faq));
  return purchasesOpen ? faqs : [PAUSED_FAQ, ...faqs];
}

export type StepIcon = 'receipt' | 'shield' | 'track' | 'browse' | 'pause';
/** "How it works" beside the bundles: buying while payments are open, browsing and tracking while they are paused. */
export function dataOnlySteps(purchasesOpen: boolean): { icon: StepIcon; title: string; desc: string }[] {
  return purchasesOpen ? [
    { icon: 'receipt', title: 'Check the total and number', desc: 'Checkout shows the bundle price, any fee and the recipient before you pay.' },
    { icon: 'shield', title: 'Pay with MoMo through Paystack', desc: 'Payments are handled by Paystack. Never share your MoMo PIN with anyone, including support.' },
    { icon: 'track', title: 'Track your order', desc: 'Follow it from confirmed payment to delivery. Timing depends on the network.' },
  ] : [
    { icon: 'browse', title: 'Browse bundles and prices', desc: 'Every network, size and current price, straight from our catalogue.' },
    { icon: 'pause', title: 'New payments are paused', desc: 'Checkout will not start a payment until payments are restored. Nothing is charged.' },
    { icon: 'track', title: 'Follow an existing order', desc: 'Use your order reference to see its status, or contact support with it.' },
  ];
}

/**
 * The orders the Data-only homepage presents: Data and Instant bundles. Orders of other kinds placed before the
 * emergency mode keep their receipts, tracking and recovery in My Orders; the homepage only points there.
 */
export const isDataOrder = (order: AuthenticatedCustomerOrderDetails) => !order.service_type || order.service_type === 'data' || order.service_type === 'instant_bundle';

/** What a signed-in customer's Data-only homepage receives: the account's own orders and the permitted actions. */
export interface DataOnlyMemberProps {
  name: string;
  greeting: string;
  /** The account's recent Data and Instant bundle orders (isDataOrder). */
  orders: AuthenticatedCustomerOrderDetails[];
  /** Recent orders of other kinds: none, all settled, or one still open (in progress or needing attention). */
  otherOrders: 'none' | 'settled' | 'open';
  loading: boolean;
  error: boolean;
  retry: () => void;
  track: (order: AuthenticatedCustomerOrderDetails) => void;
  /** Whether a new payment can start now (usePurchasesOpen). Buy again and buying words appear only then. */
  purchasesOpen: boolean;
  actions: { data: (network?: NetworkId) => void; orders: () => void; buyAgain?: (order: AuthenticatedCustomerOrderDetails) => void };
  buyAgainPending: string | null;
  /** The first-purchase Welcome Offer (renders nothing unless the server says it is waiting on this account). */
  welcome?: ReactNode;
}
