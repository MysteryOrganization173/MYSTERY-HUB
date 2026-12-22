// Pure, in-memory teaching model. No account, payment, supplier or network dependencies.
export const networks = ['MTN', 'AirtelTigo', 'Telecel'];
export const developerRates = [{ network: 'MTN', package: 'Standard 1 GB', pesewas: 409 }];
export const rate = 'GH₵' + (developerRates[0].pesewas / 100).toFixed(2);
export const operations = [
  ['networks', 'List networks', 'GET', '/networks', 'Read network labels before showing any packages.'],
  [
    'packages',
    'List packages',
    'GET',
    '/packages',
    'Find sample packages for one network. Refresh the selection when the network changes.',
  ],
  [
    'recipient',
    'Check recipient',
    'POST',
    '/eligibility',
    'Check a fictional destination against a network before purchase.',
  ],
  [
    'balance',
    'Read balance',
    'GET',
    '/balance',
    'Inspect the remaining local credits. They have no monetary value.',
  ],
  [
    'order',
    'Submit order',
    'POST',
    '/orders',
    'Create one purchase intent. A replay with the same key returns the original order without another debit.',
  ],
  [
    'status',
    'Track order',
    'GET',
    '/orders/{id}',
    'Check one reference. The simulator advances a pending outcome on the next status check.',
  ],
  ['history', 'List orders', 'GET', '/orders', 'Compare purchase references against recorded outcomes.'],
  [
    'event',
    'Webhook event',
    'POST',
    '/events',
    'Inspect an illustrative inbound notification to your server. No event is sent.',
  ],
] as const;
export type Op = (typeof operations)[number][0];
export const scenarios = {
  success: 'Successful delivery',
  pending: 'Still processing',
  uncertain: 'Uncertain submission',
  failed: 'Supplier failure',
  duplicate: 'Repeat last request',
  insufficient: 'Insufficient balance',
  invalid: 'Invalid recipient',
  missing: 'Invalid package',
};
export type Scenario = keyof typeof scenarios;
type Order = {
  id: string;
  key: string;
  package_id: string;
  recipient: string;
  status: string;
  credits: number;
};
export type Session = { balance: number; orders: Order[]; outcomes: Record<string, Scenario> };
export function initial(): Session {
  return { balance: 100, orders: [], outcomes: {} };
}
export function simulate(
  session: Session,
  op: Op,
  scenario: Scenario = 'success',
  network = networks[0],
  orderId?: string,
) {
  const [, title, method, route] = operations.find((v) => v[0] === op)!;
  const last =
    (op === 'event' || op === 'status') && orderId
      ? session.orders.find((o) => o.id === orderId)
      : session.orders.at(-1);
  const id = last?.id ?? orderId ?? 'demo_001';
  const replay = scenario === 'duplicate';
  const key = replay && last ? last.key : 'intent_' + (session.orders.length + 1);
  const recipient = scenario === 'invalid' ? 'demo_invalid' : 'demo_recipient';
  const sample = { id: network.toLowerCase() + '_demo', allowance: '1 GB', credits: 25 };
  const purchase =
    replay && last
      ? { key, package_id: last.package_id, recipient: last.recipient }
      : {
          key,
          package_id:
            scenario === 'missing' ? 'unknown' : scenario === 'insufficient' ? 'demo_large' : sample.id,
          recipient,
        };
  const event = { event_id: id + '_' + (last?.status ?? 'pending'), type: 'order.updated', order: last };
  const body =
    op === 'recipient'
      ? { network, recipient }
      : op === 'order'
        ? purchase
        : op === 'event' && last
          ? event
          : undefined;
  const path = '/example' + route.replace('{id}', id) + (op === 'packages' ? '?network=' + network : '');
  const reply = (code: number, data: unknown, next = session) => ({
    method,
    path,
    body,
    code,
    data,
    next,
    title,
  });
  const fail = (code: number, error: string, message: string) => reply(code, { error, message });
  switch (op) {
    case 'networks':
      return reply(200, { networks });
    case 'packages':
      return reply(200, {
        network,
        packages: [sample, { id: 'demo_large', allowance: 'Test only', credits: 125 }],
      });
    case 'recipient':
      return scenario === 'invalid'
        ? fail(422, 'invalid_recipient', 'Choose the eligible demo recipient.')
        : reply(200, { network, recipient, eligible: true });
    case 'balance':
      return reply(200, { credits: session.balance });
    case 'history':
      return reply(200, { orders: session.orders });
    case 'order': {
      if (replay)
        return last
          ? reply(200, { order: last, replayed: true })
          : fail(409, 'nothing_to_repeat', 'Submit a simulated order first.');
      if (scenario === 'invalid')
        return fail(422, 'invalid_recipient', 'Choose the eligible demo recipient.');
      if (scenario === 'missing') return fail(422, 'invalid_package', 'Refresh the network catalogue.');
      if (scenario === 'insufficient' || session.balance < sample.credits)
        return fail(409, 'insufficient_balance', 'Reset the sandbox or select a smaller demo package.');
      const order = {
        ...purchase,
        id: 'demo_' + String(session.orders.length + 1).padStart(3, '0'),
        status: scenario === 'uncertain' ? 'unknown' : 'pending',
        credits: sample.credits,
      };
      return reply(
        202,
        { order },
        {
          balance: session.balance - order.credits,
          orders: [...session.orders, order],
          outcomes: { ...session.outcomes, [order.id]: scenario },
        },
      );
    }
    case 'event':
      return last ? reply(200, event) : fail(404, 'no_event', 'Submit a simulated order first.');
    case 'status': {
      if (!last) return fail(404, 'no_order', 'Submit a simulated order first.');
      const outcome = session.outcomes[id];
      if (last.status !== 'pending' || outcome === 'pending') return reply(200, { order: last });
      const order = { ...last, status: outcome === 'failed' ? 'failed' : 'delivered' };
      return reply(
        200,
        { order },
        {
          ...session,
          balance: session.balance + (order.status === 'failed' ? order.credits : 0),
          orders: session.orders.map((o) => (o.id === id ? order : o)),
        },
      );
    }
  }
}
export type Result = ReturnType<typeof simulate>;
export function example(op: Op, network = networks[0]) {
  const submitted = simulate(initial(), 'order', 'success', network).next;
  return simulate(
    ['status', 'event', 'history'].includes(op) ? submitted : initial(),
    op,
    'success',
    network,
  );
}
export const json = (data: unknown) => JSON.stringify(data, null, 2);
export function request(r: Result, language: string) {
  const url = 'https://example.invalid' + r.path;
  const body = r.body ? json(r.body) : '';
  if (language === 'JavaScript')
    return (
      'const response = await fetch("' +
      url +
      '", {\n  method: "' +
      r.method +
      '"' +
      (body
        ? ',\n  headers: {"Content-Type": "application/json"},\n  body: JSON.stringify(' + body + ')'
        : '') +
      '\n});\nconsole.log(await response.json());'
    );
  if (language === 'Python')
    return (
      'import requests\n\nresponse = requests.' +
      r.method.toLowerCase() +
      '(\n    "' +
      url +
      '",' +
      (body ? '\n    json=' + body + ',' : '') +
      '\n    timeout=10\n)\nprint(response.json())'
    );
  return (
    'curl -X ' +
    r.method +
    " '" +
    url +
    "'" +
    (body ? " \\\n  -H 'Content-Type: application/json' \\\n  -d '" + body + "'" : '')
  );
}
