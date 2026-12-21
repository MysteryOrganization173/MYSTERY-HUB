import { Wifi, Smartphone, GraduationCap, Zap, Tv } from 'lucide-react';
import { guide, reference, sandbox } from './routes';

export const families = [
  {
    slug: 'data-bundles',
    name: 'Data Bundles',
    Icon: Wifi,
    color: '#39e698',
    short: 'Mobile data packages',
    goal: 'Let customers choose a mobile data package and follow delivery inside your app.',
    example:
      'A bundle reseller could keep its existing checkout and use a shared catalogue to show eligible packages for each network.',
    decision:
      'Keep the recipient separate from the signed-in buyer. A customer may buy data for another phone. Confirm both the destination and the package before submission.',
  },
  {
    slug: 'airtime',
    name: 'Airtime',
    Icon: Smartphone,
    color: '#73b6ff',
    short: 'Mobile credit top-ups',
    goal: 'Bring mobile airtime top-ups into an existing customer or agent workflow.',
    example:
      'A field operations team could distribute call credit to staff phones and match each top-up to a staff allowance.',
    decision:
      'Display the phone number, network and amount together at confirmation. Track each recipient individually so a partial failure would never require repeating an entire batch.',
  },
  {
    slug: 'education',
    name: 'Education',
    Icon: GraduationCap,
    color: '#b69aff',
    short: 'Results checker vouchers',
    goal: 'Help learners obtain results checker vouchers through education platforms.',
    example:
      'A student portal could guide a candidate to the correct voucher for their exam and provide a private place to retrieve it later.',
    decision:
      'Treat a voucher like a secret. Keep codes out of analytics, email previews and support screenshots. Plan a private retrieval flow for the original buyer.',
  },
  {
    slug: 'utilities',
    name: 'Utilities',
    Icon: Zap,
    color: '#ffbe58',
    short: 'Electricity and water',
    goal: 'Connect service accounts to electricity or water payment flows where providers permit.',
    example:
      'A property management app could associate a utility reference with a unit and attach a receipt to the correct tenancy.',
    decision:
      'Distinguish meter identifiers from billing accounts. A household can have several meters. Show the service type and masked destination before confirmation.',
  },
  {
    slug: 'entertainment',
    name: 'Entertainment',
    Icon: Tv,
    color: '#f388ae',
    short: 'TV subscriptions',
    goal: 'Help viewers renew supported television subscriptions from a service they already use.',
    example:
      'A subscription manager could pair renewal reminders with a review of the selected package and decoder account.',
    decision:
      'Keep renewal and package changes separate. Show the intended subscription and account together, and wait for confirmed activation before marking a renewal complete.',
  },
];

export type Article = {
  url: string;
  group: string;
  title: string;
  intro: string;
  sections: [string, string][];
};
export const articles: Article[] = [
  {
    url: guide,
    group: 'Start here',
    title: 'Introduction',
    intro:
      'Mystery Hub Developers previews a way to offer digital services in Ghana through your own website or app. Data bundles are the first focus.',
    sections: [
      [
        'What you can try today',
        'Read the integration guides and run a simulated package lookup in your browser. All examples use fictional data. You need no account, API key or payment.',
      ],
      [
        'How an integration could work',
        'Your app would own the customer experience. Your server would request a catalogue, check the recipient and submit an order. It would then track delivery and reconcile the outcome against your records.',
      ],
      [
        'Access and availability',
        'A free, isolated sandbox and approval-based production access are planned. The API contract, provider coverage and commercial terms are still under review. Live orders and credentials are unavailable.',
      ],
    ],
  },
  {
    url: guide + '/getting-started',
    group: 'Start here',
    title: 'Getting started',
    intro: 'Use the example catalogue to prototype a package picker without connecting to a provider.',
    sections: [
      [
        'Read the example',
        'Open the reference and compare the request with the response. Use the package ID as the selection value and the allowance as the visible label. Two offers might share a label.',
      ],
      [
        'Try an empty result',
        'In the sandbox preview, select the empty catalogue. Clear any previous selection and disable confirmation. Explain that there are no packages for this network.',
      ],
      [
        'Plan for uncertainty',
        'Switch to the simulated error. A failed lookup tells you nothing about availability. Offer a retry and keep the selected network so the customer can recover without starting over.',
      ],
    ],
  },
  {
    url: guide + '/data-bundles',
    group: 'Data Bundles',
    title: 'Catalogue and recipients',
    intro:
      'Separate what a network offers from what one recipient can receive. A catalogue alone cannot confirm eligibility.',
    sections: [
      [
        'Package selection',
        'Associate a selection with its network. When the network changes, discard the old package and ignore any late responses for the previous network.',
      ],
      [
        'Recipient verification',
        'Ask for the destination number explicitly. Preserve leading zeroes and allow corrections. Number portability means a prefix alone cannot establish the current network.',
      ],
      [
        'Review before ordering',
        'Show the destination, network, allowance, validity and total cost when confirmed terms become available. If a package changes, ask the customer to review it again.',
      ],
    ],
  },
  {
    url: guide + '/orders',
    group: 'Data Bundles',
    title: 'Order lifecycle',
    intro:
      'Design for the gap between submitting an order and learning whether the recipient received data. These are proposed workflow concepts.',
    sections: [
      [
        'Idempotency',
        'Give each purchase intent a unique local reference before submission. Keep it across retries. A new intentional purchase needs a new reference, even for the same recipient and bundle. Server-side deduplication rules are pending.',
      ],
      [
        'Pending delivery',
        'A timeout can occur after acceptance. Keep the order unresolved and check its status before attempting another submission. Never present acceptance alone as delivery.',
      ],
      [
        'Reconciliation',
        'Match final outcomes to your original references. Flag missing or conflicting records for review. If webhooks become available, expect duplicate deliveries and verify authenticity before updating an order.',
      ],
    ],
  },
  {
    url: guide + '/security',
    group: 'Integration',
    title: 'Security and access',
    intro: 'Plan a server boundary between customer devices and future Mystery Hub credentials.',
    sections: [
      [
        'Authentication',
        'Keep future secrets in server-side secret storage. A browser bundle, mobile app or public repository can reveal embedded keys. The authentication scheme has yet to be approved.',
      ],
      [
        'Separate environments',
        'Use synthetic recipients for tests and distinct configuration for each environment. Block test jobs from accessing production credentials. This preview never issues credentials.',
      ],
      [
        'Protect personal data',
        'Mask phone numbers in logs, restrict access to receipts and redact payloads before sharing diagnostics. Store only the information needed to resolve the order.',
      ],
    ],
  },
  {
    url: reference,
    group: 'Integration',
    title: 'List data packages',
    intro:
      'Illustrative API reference for a catalogue lookup. The path, fields and responses below are fictional and may change.',
    sections: [
      [
        'Request',
        'Filter a sample catalogue by network. This example has no body or credentials. Production authentication and headers are undecided.',
      ],
      [
        'Response',
        'An empty packages array means the lookup succeeded with no matching offers. Package IDs are opaque strings.',
      ],
      [
        'Errors',
        'An invalid network produces a simulated validation error. Correct the selection before retrying. No production error codes have been assigned.',
      ],
    ],
  },
  {
    url: sandbox,
    group: 'Integration',
    title: 'Sandbox preview',
    intro:
      'Simulate a catalogue lookup locally. Choose a scenario and run it to see how your interface could respond. No request leaves this page.',
    sections: [
      [
        'Try a lookup',
        'All values are synthetic. This browser demo has no connection to a live sandbox or supplier.',
      ],
      [
        'Check your interface',
        'Compare an empty result with an invalid network. Only the latter needs a correction. Neither should leave a previously selected package ready to buy.',
      ],
    ],
  },
];
