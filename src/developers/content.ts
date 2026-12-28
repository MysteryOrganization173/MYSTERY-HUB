import type { Op } from './model';
import { Wifi, Smartphone, GraduationCap, Zap, Tv } from 'lucide-react';
import { guide } from './routes';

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
  op?: Op;
  group: string;
  title: string;
  intro: string;
  sections: [string, string][];
};
export const articles: Article[] = [
  {
    url: guide,
    op: 'networks',
    group: 'Start here',
    title: 'Introduction',
    intro:
      'Mystery Hub Developers previews a way to offer digital services in Ghana through your own website or app. Data bundles are the first focus.',
    sections: [
      [
        'What you can try today',
        'Read the integration guides and run a simulated package lookup in your browser. The simulator uses fictional orders and credits. You need no account, API key or payment.',
      ],
      [
        'How an integration could work',
        'Your app would own the customer experience. Your server would request a catalogue, check the recipient and submit an order. It would then track delivery and reconcile the outcome against your records.',
      ],
      [
        'Access and availability',
        'Simulate orders without a key or use the authenticated test API for simulated purchases and refunds. Live ordering is unavailable.',
      ],
    ],
  },
  {
    url: guide + '/getting-started',
    op: 'packages',
    group: 'Start here',
    title: 'Getting started',
    intro: 'Use the example catalogue to prototype a package picker without connecting to a provider.',
    sections: [
      [
        'Read the example',
        'Open the reference and compare the request with the response. Use the package ID as the selection value and the allowance as the visible label. Two offers might share a label.',
      ],
      [
        'Submit a test order',
        'Open Submit order in the sandbox. Choose Successful delivery and run it once. Record the demo ID. The balance drops from 100 to 75 credits and the order starts pending. Choose Track order and run again to see delivery.',
      ],
      [
        'Plan for uncertainty',
        'Select Submit order, choose Repeat last request and run again. Compare the ID and balance. Now try Uncertain submission. The server outcome is unknown, so keep the reference and investigate before submitting another purchase.',
      ],
    ],
  },
  {
    url: guide + '/access',
    group: 'Start here',
    title: 'Accounts and environments',
    intro:
      'Explore without signing in. The public sandbox runs in your browser and forgets its orders when you leave.',
    sections: [
      [
        'Local sandbox',
        'Choose synthetic recipients and networks. Every session starts with 100 credits. These units have no cash value. Reset clears the session without affecting the storefront.',
      ],
      [
        'Test activation',
        'Sign in or register in Console. Verify your phone by SMS and accept the preview terms. Eligible accounts activate automatically.',
      ],
      [
        'Production boundary',
        'Manage test credentials in Console. Access may be suspended for abuse. Production access awaits approval.',
      ],
    ],
  },
  {
    url: guide + '/test-api',
    group: 'Integration',
    title: 'Authenticated test API',
    intro: 'Use virtual GHS to verify eligibility, order bundles and reconcile simulated deliveries.',
    sections: [
      [
        'Activate test access',
        'Open Console and sign in or register. Request an SMS on your registered phone, enter the six-digit code and accept the preview terms. Use WhatsApp support if SMS is unavailable.',
      ],
      [
        'Create a key',
        'In API keys, create a named credential. Save it immediately in a secret manager and inject it as MH_TEST_KEY on your server. Keep it out of logs, URLs and browser code. Replacement revokes the previous key immediately.',
      ],
      [
        'Send a request',
        'Use GET with a Bearer test key. Choose ping for connectivity, networks for fictional network IDs or packages for their catalogue. Match requestId to Requests in your console.',
      ],
      [
        'Handle errors',
        'For 401, check the key and profile status. Limit all keys in an environment together to 30 requests per minute. On 429 wait for Retry-After before trying again. On 503 back off and retry later.',
      ],
    ],
  },
  {
    url: guide + '/conventions',
    group: 'Integration',
    title: 'Request conventions',
    op: 'packages',
    intro:
      'Call the authenticated Test API from your server using your test key. The public simulator runs separately in your browser.',
    sections: [
      [
        'Reading a request',
        'GET examples put filters in the URL. POST examples use a JSON body. Send the Bearer key in the Authorization header. The test environment uses virtual funds.',
      ],
      [
        'Interpreting a result',
        'Inspect the HTTP status and the JSON body together. HTTP 200 means the request succeeded. Check status and financial before reporting delivery. Only a delivered status represents fulfillment.',
      ],
      [
        'Identifiers',
        'Store network, package ID and purchase key alongside the returned order ID. Keep identifiers as strings and avoid deriving business rules from their spelling.',
      ],
    ],
  },
  {
    url: guide + '/data-bundles',
    op: 'recipient',
    group: 'Integration',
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
    op: 'order',
    group: 'Integration',
    title: 'Order lifecycle',
    intro:
      'Design for the gap between submitting an order and learning whether the recipient received data. Use the order ID to track a sandbox purchase and reconcile its ledger entries.',
    sections: [
      [
        'Idempotency',
        'Give each purchase intent a unique local reference before submission. Keep it across retries. A new intentional purchase needs a new reference, even for the same recipient and bundle. The test API deduplicates by account, environment and Idempotency-Key.',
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
    intro: 'Plan a server boundary between customer devices and Mystery Hub test credentials.',
    sections: [
      [
        'Authentication',
        'Keep test keys in server-side secret storage. Never embed a key in a client, URL or repository. Replace exposed keys immediately.',
      ],
      [
        'Separate environments',
        'Use fictional data in the simulator. Test credentials authorize sandbox operations only.',
      ],
      [
        'Protect personal data',
        'Mask phone numbers in logs, restrict access to receipts and redact payloads before sharing diagnostics. Store only the information needed to resolve the order.',
      ],
    ],
  },
  {
    url: guide + '/balances',
    group: 'Integration',
    title: 'Pricing and balances',
    op: 'balance',
    intro: 'Design a purchasing ledger separately from retail checkout. Use virtual funds in Test. Live funding is unavailable.',
    sections: [
      [
        'Package pricing',
        'Look up the exact network and package before displaying a quote. Reconfirm any changed price with the buyer. A single preview price does not establish a per-gigabyte tariff.',
      ],
      [
        'Prepaid purchasing',
        'The developer balance is restricted to eligible purchases. An earlier balance check cannot reserve funds. Two concurrent purchases could both see the same available amount.',
      ],
      [
        'Wallet-free Checkout · Coming soon',
        'Your customer would select a bundle in your app and pay through managed checkout. Mystery Hub would verify payment, fulfill the order and record eligible earnings. Settlement would depend on fulfillment and financial checks. An approved pilot is planned. No prepaid supplier balance would be needed.',
      ],
      [
        'Demo accounting',
        'The simulation uses 25 credits for a standard example. An unsuccessful supplier result returns them once. This teaches reconciliation without promising a production refund policy.',
      ],
    ],
  },
  {
    url: guide + '/webhooks',
    group: 'Integration',
    title: 'Webhook events',
    op: 'event',
    intro:
      'Plan for delivery updates arriving on your server after an order request has finished. This preview sends no callbacks.',
    sections: [
      [
        'Receive safely',
        'Check the X-MH-Signature hex HMAC-SHA256 over X-MH-Timestamp, a period and the raw body using the endpoint secret. Reject timestamps over five minutes old. Keep event processing separate from the customer-facing request.',
      ],
      [
        'Handle repeated events',
        'Persist a unique event identifier with the update. If the same event arrives twice, acknowledge the repeat without repeating customer notifications or accounting entries.',
      ],
      [
        'Resolve conflicts',
        'A late pending event should never overwrite a confirmed delivery. If records disagree, fetch the latest status and flag the discrepancy for reconciliation.',
      ],
    ],
  },
  {
    url: guide + '/errors',
    group: 'Reliability',
    title: 'Errors and retries',
    op: 'status',
    intro: 'Choose the next action based on whether the purchase could already have reached a supplier.',
    sections: [
      [
        'Rejected before submission',
        'In the simulator, 422 means a recipient or package needs correction. A 409 insufficient balance response creates no order. Return to selection instead of repeating the unchanged request.',
      ],
      [
        'Unknown outcome',
        'A connection can drop after a supplier receives the request. Keep the purchase key, pause automatic retries and check the original reference. Escalate uncertain outcomes with redacted evidence.',
      ],
      [
        'Reconcile before retrying',
        'Compare order status with the local ledger. For a confirmed failure, check the debit and any reversal before creating a new intent. Production retry intervals and limits remain undecided.',
      ],
    ],
  },
  {
    url: guide + '/support',
    group: 'Resources',
    title: 'Support and FAQs',
    intro:
      'For existing retail orders, use Mystery Hub support with your order reference. The public simulator stores orders in this tab. Signed-in test orders persist until reset.',
    sections: [
      [
        'Do I need an account?',
        'Browse or simulate without signing in. Use a Mystery Hub account for authenticated tests.',
      ],
      [
        'Is wallet-free checkout available?',
        'Coming soon. Processing charges, eligibility and settlement terms are pending. Earnings and instant payouts are not guaranteed.',
      ],
      [
        'Can I fund a balance?',
        'No. The pricing preview describes an intended developer rate. Test credits cannot be purchased, transferred or redeemed.',
      ],
      [
        'How do I report a problem?',
        'Note the page, browser, scenario and steps needed to reproduce it. Use the Help link below. Remove phone numbers, credentials, receipts and personal details from screenshots.',
      ],
    ],
  },
];
