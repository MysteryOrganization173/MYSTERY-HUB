import { testRoot } from '../../shared/developerPreview';
export const root = 'https://mysterybundlehub.com' + testRoot;
export const live = root.replace('/test/', '/live/');
const pkg = {
  id: 'test_001',
  network: 'demo-north',
  allowance: '1 GB',
  amount_minor: 409,
  currency: 'GHS',
  version: 1,
  available: true,
};
const order = {
  id: '352f63fa-1ce1-4eef-b1ad-8a1cf38471a8',
  package_id: pkg.id,
  amount_minor: 409,
  version: 1,
  status: 'delivered',
  financial: 'debited',
  delayed: false,
  policy: 'confirm_unverified',
  confirmed_at: null,
  recipient_suffix: '4567',
  network: pkg.network,
  allowance: pkg.allowance,
  last_observed_at: null,
  eligibility_status: 'verified',
  eligibility_at: '2026-12-01T09:00:00Z',
  fulfillment_category: 'standard',
  next_action: 'reconcile',
  created_at: '2026-12-01T09:00:00Z',
  updated_at: '2026-12-01T09:00:01Z',
};
export const input = { recipient: '0241234567', package_id: pkg.id, version: 1 };
export const scenarios = [
  'success',
  'unverified',
  'delayed',
  'failed',
  'timeout',
  'suspended',
  'unavailable',
  'ineligible',
  'maintenance',
  'insufficient',
  'rate_limit',
  'webhook_retry',
];
export const ops: [string, string, object][] = [
  [
    'packages',
    'Read current offers. Save the integer version and amount in pesewas.',
    {
      packages: [
        pkg,
        { ...pkg, id: 'test_002', network: 'demo-south', amount_minor: 850, allowance: '2 GB' },
      ],
    },
  ],
  ['packages/{packageId}', 'Refresh one offer before checkout. Ask again if the price changes.', pkg],
  [
    'recipients/check',
    'Check eligibility without reserving money. Eligibility can change before submission.',
    {
      eligibility_status: 'eligible',
      confirmation_required: false,
      recipient_state: 'verified',
      verification_available: true,
      delayed_allowed: false,
      reason_code: 'verified',
      financial: 'not_charged',
      fulfillment_category: 'standard',
      next_action: 'submit',
      charged: false,
      package: pkg,
    },
  ],
  [
    'orders',
    'Submit one purchase. A reservation reduces available credit. Delivery captures it. Failed test delivery credits a refund.',
    order,
  ],
  [
    'orders/{orderId}/confirm',
    'Only after explicit consent to a possible multi-day delay. Confirm the original ID within five minutes. Repeating confirmation returns its current state.',
    {
      ...order,
      status: 'verification_pending',
      financial: 'reserved',
      delayed: true,
      eligibility_status: 'unverified',
      fulfillment_category: 'delayed',
      next_action: 'check_status',
      confirmed_at: order.updated_at,
    },
  ],
  [
    'orders/{orderId}',
    'Read the current state. Poll with backoff while pending. Never reorder an uncertain delivery.',
    order,
  ],
  ['orders', 'Find past purchases in this environment.', { orders: [order] }],
  [
    'transactions',
    'Match reference to an order or deposit. Sum available_delta and reserved_delta separately in pesewas.',
    { transactions: [] },
  ],
  [
    'events',
    'Inspect event IDs, payloads and delivery attempts. Reconcile with order status before applying changes.',
    { events: [] },
  ],
  [
    'balance',
    'Read spendable and held funds in pesewas. Test funds have no cash value.',
    { available_minor: 99591, reserved_minor: 0, currency: 'GHS', virtual: true },
  ],
  [
    'status',
    'Check purchasing and verification controls before checkout.',
    { purchases: true, verification: true, delayed: true },
  ],
  ['networks', 'Read network identifiers for this catalogue.', { networks: ['demo-north', 'demo-south'] }],
  [
    'account',
    'Check account identity and default recipient policy.',
    { account_id: 'example-account', policy: 'confirm_unverified' },
  ],
  ['ping', 'Check credentials and connectivity.', { status: 'ok' }],
];
export const errors: [number, string, string][] = [
  [401, 'invalid_key', 'Check the environment and replace a revoked key.'],
  [403, 'live_unavailable', 'Live access is closed or commercial terms need approval. Use Test.'],
  [403, 'spending_limit', 'Daily limit reached. Wait or ask an administrator.'],
  [404, 'package_missing', 'Refresh the package list.'],
  [404, 'missing', 'Check order ID, environment and sandbox reset history.'],
  [409, 'active_order', 'An earlier order exists. Inspect its status and held funds.'],
  [409, 'recipient_restricted', 'Review verification policy or wait for network support.'],
  [409, 'confirmation_closed', 'Check the original uncharged order before requesting new consent.'],
  [409, 'order_limit', 'Review your maximum purchase amount.'],
  [409, 'pending_limit', 'Reconcile pending orders before taking more purchases.'],
  [409, 'reserve_limit', 'Check outstanding reservations and the account limit.'],
  [409, 'balance_limit', 'Check your purchasing balance and pending deposits before funding.'],
  [403, 'funding_restricted', 'Check account access and any financial hold with support.'],
  [422, 'invalid_request', 'Check recipient, package ID, version and purchase key.'],
  [409, 'delay_limit', 'Reconcile outstanding delayed orders first.'],
  [409, 'quote_changed', 'Fetch the new version and show the revised total before a new attempt.'],
  [409, 'insufficient_balance', 'Check available credit and reservations before trying again.'],
  [
    409,
    'idempotency_conflict',
    'An earlier intent exists. Recover it with its original body and inspect the ledger.',
  ],
  [422, 'invalid_recipient', 'Supply a valid Ghana mobile number as text.'],
  [422, 'idempotency_required', 'Send 8–96 letters, digits, dots, underscores or hyphens.'],
  [422, 'invalid_field', 'Remove unsupported fields.'],
  [422, 'invalid_scenario', 'Use a documented test scenario. Omit scenario on Live.'],
  [422, 'ineligible', 'Select an eligible destination or package.'],
  [422, 'policy', 'Choose the account default or a stricter policy.'],
  [422, 'filter', 'Use a positive page and valid ISO dates.'],
  [503, 'test_paused', 'Test access is paused. Wait for service restoration.'],
  [503, 'maintenance', 'Purchasing is paused. Recheck status later.'],
  [503, 'supplier_unavailable', 'Wait for an approved supplier route.'],
  [503, 'eligibility_unknown', 'Eligibility is uncertain. Wait and repeat the check.'],
  [503, 'verification_suspended', 'Stop verification requests until service resumes.'],
  [503, 'verification_unavailable', 'Wait for verification to recover.'],
  [429, 'rate_limited', 'Wait for Retry-After or at least 60 seconds. Retry unchanged.'],
  [
    503,
    'unavailable',
    'The outcome may be unknown. Check orders and retry with identical intent and body after backoff.',
  ],
];
export const endpoint = (i: number) => {
  const [path, description, example] = ops[i];
  const method = [2, 3, 4].includes(i) ? 'POST' : 'GET';
  const body = [2, 3].includes(i) ? input : undefined;
  const response = {
    success: true,
    environment: 'test',
    requestId: 'e80454d6-cabc-4815-a8e7-4a2679b76d24',
    ...example,
  };
  const url = root + '/' + path.replace('{packageId}', pkg.id).replace('{orderId}', order.id);
  const headers = {
    'Content-Type': 'application/json',
    ...(i === 3 ? { 'Idempotency-Key': 'demo-purchase-001' } : {}),
  };
  return { method, body, response, url, headers, path, description };
};
export function downloads() {
  const paths: Record<string, any> = {};
  const item = ops.map((_, i) => {
    const { method, body, response, headers, path, description } = endpoint(i);
    const parameters: any[] = [];
    if (i === 3)
      parameters.push({
        in: 'header',
        name: 'Idempotency-Key',
        required: true,
        schema: { type: 'string', pattern: '^[a-zA-Z0-9._-]{8,96}$' },
      });
    if (path.includes('{'))
      parameters.push({
        in: 'path',
        name: i === 1 ? 'packageId' : 'orderId',
        required: true,
        schema: { type: 'string' },
      });
    if ([6, 7, 8].includes(i))
      for (const name of ['page', 'from', 'to'])
        parameters.push({
          in: 'query',
          name,
          schema:
            name === 'page'
              ? { type: 'integer', minimum: 1, maximum: 10000 }
              : { type: 'string', format: 'date-time' },
        });
    const entry = (paths['/' + path] ??= {});
    entry[method.toLowerCase()] = {
      summary: description,
      parameters,
      ...(body
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  example: body,
                  schema: {
                    type: 'object',
                    required: ['recipient', 'package_id', ...(i === 3 ? ['version'] : [])],
                    additionalProperties: false,
                    properties: {
                      recipient: { type: 'string' },
                      package_id: { type: 'string' },
                      version: { type: 'integer' },
                      policy: {
                        type: 'string',
                        enum: ['verified_only', 'confirm_unverified', 'accept_delayed'],
                      },
                      scenario: { type: 'string', description: 'Test only', enum: scenarios },
                    },
                  },
                },
              },
            },
          }
        : {}),
      responses: {
        200: {
          description: 'Operation complete. Inspect order status.',
          content: { 'application/json': { example: response } },
        },
        default: {
          description: 'See errors.json. Retry uncertain orders unchanged.',
          content: {
            'application/json': {
              example: {
                success: false,
                code: 'invalid_key',
                error: 'Use an active key from this environment.',
                environment: 'test',
                requestId: response.requestId,
              },
            },
          },
        },
      },
    };
    return {
      name: method + ' /' + path,
      request: {
        method,
        description: ops[i][1],
        url: '{{baseUrl}}/' + path.replace(/\{(\w+)\}/g, '{{$1}}'),
        header: Object.entries(headers).map(([key, value]) => ({
          key,
          value: key === 'Idempotency-Key' ? '{{intent}}' : value,
        })),
        ...(body ? { body: { mode: 'raw', raw: JSON.stringify(body).replace('1}', '{{version}}}') } } : {}),
      },
    };
  });
  return {
    'openapi.json': {
      openapi: '3.0.3',
      info: {
        title: 'Mystery Hub Developers',
        version: '1.1.0',
        description:
          'Test examples. Live requires approval, current terms, separate credentials and qualified products. Omit scenario for live requests.',
      },
      servers: [{ url: root }, { url: live, description: 'Disabled' }],
      security: [{ bearer: [] }],
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
      paths,
    },
    'postman.json': {
      info: {
        name: 'Mystery Hub · Test',
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
      },
      auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{testKey}}', type: 'string' }] },
      item,
    },
    'environment.json': {
      name: 'Mystery Hub · Test',
      _postman_variable_scope: 'environment',
      values: Object.entries({
        baseUrl: root,
        testKey: '',
        version: '1',
        intent: 'demo-purchase-001',
        packageId: pkg.id,
        orderId: '',
      }).map(([key, value]) => ({
        key,
        value,
        enabled: true,
        type: key === 'testKey' ? 'secret' : 'default',
      })),
    },
    'errors.json': errors.map(([http, code, recovery]) => ({ http, code, recovery })),
  };
}
