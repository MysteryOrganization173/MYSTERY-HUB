import { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Terminal,
  CodeXml,
  Smartphone,
  Radio,
  Wallet,
  Server,
  Activity,
  CheckCircle2,
  Layers,
  ScanLine,
  Webhook,
  RotateCcw,
} from 'lucide-react';
import { Circuit } from './Circuit';
import { families } from './content';
import { base, guide, product, pricing, reference, sandbox, workspace } from './routes';
import { networks, example, json, rate, initial, simulate } from './model';
import { Code, Picker } from './Example';

function Actions() {
  return (
    <div className="actions">
      <a className="action primary" href={workspace}>
        <BookOpen />
        Open console
        <ArrowRight />
      </a>
      <a className="action" href={sandbox}>
        <Terminal />
        Try sandbox
      </a>
    </div>
  );
}
function Lookup() {
  const [network, pick] = useState(networks[0]);
  const r = example('packages', network);
  return (
    <section className="wrap split" id="coverage">
      <div>
        <div className="eyebrow">
          <Radio />
          Network coverage
        </div>
        <h2>One catalogue, three networks</h2>
        <p>
          Mystery Hub sells data bundles for MTN, AirtelTigo and Telecel in Ghana, subject to availability.
          Choose a network to see a fictional catalogue response.
        </p>
        <Picker network={network} set={pick} />
        <p className="note">
          Local demo only. Credits have no cash value. Live API coverage is still under review.
        </p>
        <a className="try" href={product}>
          Explore Data Bundles API <ArrowRight />
        </a>
      </div>
      <div>
        <div className="method">
          <b>GET</b> {r.path}
        </div>
        <Code label="Simulated response · 200" value={json(r.data)} />
      </div>
    </section>
  );
}
const steps = [
  [Smartphone, 'Your app', 'Select a package and confirm the recipient.'],
  [Server, 'Your server', 'Submit a unique purchase key to the Test API.'],
  [Wallet, 'Balance', 'Check and debit restricted purchasing funds.'],
  [Radio, 'Mobile network', 'Follow processing through to a network outcome.'],
  [Activity, 'Reconciliation', 'Match the status and debit to your own records.'],
] as const;
function Flow() {
  return (
    <section className="wrap band">
      <div className="eyebrow">Test integration</div>
      <h2>Follow a bundle from app to recipient</h2>
      <div className="flow">
        {steps.map(([Icon, title, desc]) => (
          <div key={title}>
            <Icon />
            <h3>{title}</h3>
            <p>{desc}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
function Rate({ detail = false }: { detail?: boolean }) {
  return (
    <div className="rate">
      <div className="eyebrow">
        <Radio />
        MTN · Standard 1 GB
      </div>
      <strong>{rate}</strong>
      <h3>Developer rate preview</h3>
      <p>
        Subject to package confirmation and commercial activation. This rate applies only to the indicated
        bundle.
      </p>
      {!detail && (
        <a className="try" href={pricing}>
          See pricing <ArrowRight />
        </a>
      )}
    </div>
  );
}
function Closing() {
  return (
    <section className="wrap closing">
      <div>
        <h2>Simulate your first order</h2>
        <p>Run the example locally. No account or API key required.</p>
      </div>
      <Actions />
    </section>
  );
}
export function Home({ full }: { full: boolean }) {
  return (
    <>
      <section className="hero">
        <div className="wrap">
          <div className="intro">
            <div className="eyebrow">
              <Terminal />
              Developer preview
            </div>
            <h1>
              Build with
              <br />
              <span>Mystery Hub</span>
            </h1>
            <p>
              Bring mobile data bundles into your app in Ghana. Read the docs and simulate an order today.
              Test purchases and refunds with virtual funds in the console.
            </p>
            <Actions />
          </div>
          <Circuit />
        </div>
      </section>
      <Lookup />
      <Flow />
      <section className="wrap split">
        <div>
          <div className="eyebrow">
            <Layers />
            Integration guides
          </div>
          <h2>Build for your customers</h2>
          <div className="links">
            {[
              ['Reseller websites', 'Compare packages and check eligibility', guide + '/data-bundles'],
              ['Customer apps', 'Keep order status in sync with webhooks', guide + '/webhooks'],
              ['Agent and staff tools', 'Reconcile each purchase by reference', guide + '/orders'],
              ['Server integrations', 'Browse v1 and download a starter', reference],
            ].map(([name, text, url]) => (
              <a key={url} href={url}>
                <span>
                  {name}
                  <small>{text}</small>
                </span>
                <ArrowRight />
              </a>
            ))}
          </div>
        </div>
        <div>
          <Rate />
          <p className="note">
            Try funding with virtual GHS in Console. Commercial deposits and purchases remain closed.
          </p>
        </div>
      </section>
      <section className="wrap checkoutFlow">
        <div className="eyebrow">Coming soon</div>
        <h2>Wallet-free Checkout</h2>
        <p>
          Offer data bundles in your app without keeping a prepaid supplier balance. Mystery Hub would manage
          an approved hosted checkout and verify payments. Your app could track orders and reconcile results.
        </p>
        <a className="try" href={pricing + '#checkout'}>
          Compare integration models <ArrowRight />
        </a>
      </section>
      {full && (
        <section className="wrap band" id="apis">
          <h2>API roadmap</h2>
          <div className="families">
            {families.map(({ slug, name, Icon, short, color }, i) => (
              <a key={slug} href={base + '/apis/' + slug}>
                <div>
                  <Icon style={{ color }} />
                  <ArrowRight />
                </div>
                <h3>{name}</h3>
                <p>{short}</p>
                <small>{i ? 'Planned' : 'Docs preview'}</small>
              </a>
            ))}
          </div>
        </section>
      )}
      <section className="wrap split faq">
        <div>
          <div className="eyebrow">Before you build</div>
          <h2>Developer questions</h2>
          <a className="try" href={guide}>
            Browse documentation <ArrowRight />
          </a>
        </div>
        <div>
          {[
            [
              'Does wallet-free mean fee-free?',
              'No. Processing fees, eligibility and settlement rules are pending. The initial pilot would be limited to approved integrations.',
            ],
            [
              'Can I use my existing account?',
              'Explore without an account. Sign in to the console with your Mystery Hub account. Verify your phone by SMS and accept the preview terms to activate test access.',
            ],
            [
              'Does testing cost anything?',
              'The sandbox is free. All balances and orders are fictional. The preview price cannot be used to buy data today.',
            ],
            [
              'How should I verify a recipient?',
              'Confirm the number and network with the buyer. Plan to check eligibility on your server before submitting the order. A phone prefix alone can be misleading.',
            ],
            [
              'How will I know a bundle was delivered?',
              'Keep the order ID. Check its status and reconcile it with webhook events. Confirm only when the status is confirmation_required.',
            ],
            [
              'Can I connect my server now?',
              'Integrate against the authenticated test API. Live credentials, developer funding and production integrations are unavailable.',
            ],
          ].map(([q, a]) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </div>
      </section>
      <Closing />
    </>
  );
}
export function Pricing() {
  return (
    <>
      <section className="wrap split feature">
        <div>
          <div className="eyebrow">
            <Wallet />
            Pricing preview
          </div>
          <h1>Developer pricing</h1>
          <p>
            Plan around the exact bundle your customer selects. Developer purchasing is forthcoming and retail
            prices remain separate.
          </p>
          <a href={guide + '/balances'} className="try">
            How balances would work <ArrowRight />
          </a>
        </div>
        <Rate detail />
      </section>
      <section className="wrap band">
        <div className="eyebrow">Package coverage</div>
        <h2>Rates by network</h2>
        {networks.map((n, i) => (
          <div className="priceRow" key={n}>
            <strong>{n}</strong>
            <span>{i ? 'Package list pending' : 'Standard 1 GB'}</span>
            <b>{i ? 'Forthcoming' : rate + ' · Preview'}</b>
          </div>
        ))}
        <p className="note">
          Other MTN sizes have no confirmed developer rate. Do not multiply the 1 GB preview by the number of
          gigabytes.
        </p>
      </section>
      <section className="wrap split">
        <div>
          <h2>Prepaid API</h2>
          <p>
            You would collect customer payments and fund a balance restricted to approved developer purchases.
            Each order would use the applicable package rate. Funding and production access are unavailable.
          </p>
        </div>
        <div>
          <h2>Volume pricing</h2>
          <p>
            Higher purchasing volumes may qualify for better rates in the future. Eligibility, thresholds and
            discounts have yet to be set.
          </p>
        </div>
      </section>
      <section id="checkout" className="wrap checkoutFlow">
        <div className="eyebrow">Coming soon · Limited pilot</div>
        <h2>Wallet-free Checkout</h2>
        <p>Keep bundle selection in your app without pre-funding a developer purchasing balance.</p>
        <ol>
          {[
            'Your customer picks a bundle in your app.',
            'They pay through Mystery Hub managed checkout.',
            'Mystery Hub verifies payment and fulfills the order.',
            'Eligible earnings are recorded for your integration.',
            'Settlement eligibility follows fulfillment and financial checks.',
          ].map((step, i) => (
            <li key={step}>
              <b>0{i + 1}</b>
              {step}
            </li>
          ))}
        </ol>
        <p>
          We plan to begin with approved integrations and expand as reliability and supplier funding allow.
          Processing charges, eligibility and settlement arrangements are still under review. No unrestricted
          credit, guaranteed earnings or immediate payouts are offered.
        </p>
      </section>
      <Closing />
    </>
  );
}

export function Product() {
  const [stage, set] = useState(0);
  const order = simulate(initial(), 'order');
  const delivered = simulate(order.next, 'status');
  const result = [example('recipient'), order, delivered, simulate(delivered.next, 'event')][stage];
  return (
    <>
      <section className="wrap split feature">
        <div>
          <div className="eyebrow">
            <Radio />
            Integration preview
          </div>
          <h1>
            Data Bundles <span>API</span>
          </h1>
          <p>
            Design a bundle checkout inside your website or mobile app. Follow a fictional MTN purchase from
            eligibility to delivery, one step at a time.
          </p>
          <div className="timeline">
            {['Check recipient', 'Submit order', 'Track delivery', 'Inspect webhook'].map((s, i) => (
              <button key={s} aria-pressed={stage === i} onClick={() => set(i)}>
                0{i + 1} <span>{s}</span>
                <ArrowRight />
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="method">
            <b>{result.method}</b> {result.path}
          </div>
          <Code
            label={stage === 3 ? 'Sample inbound event' : 'Simulation · ' + result.code}
            value={json(result.data)}
          />
          <a className="try" href={sandbox}>
            Open sandbox <ArrowRight />
          </a>
        </div>
      </section>
      <section className="wrap band">
        <div className="eyebrow">Integration checklist</div>
        <h2>Design for real delivery conditions</h2>
        <p>
          Today’s storefront covers MTN, AirtelTigo and Telecel where available. API support and technical
          contracts are planned.
        </p>
        <div className="manual">
          {(
            [
              [
                Layers,
                'Discover packages',
                'Refresh the catalogue when a network changes. Save the package ID alongside the displayed allowance.',
                reference + '#packages',
              ],
              [
                ScanLine,
                'Confirm eligibility',
                'Ask the buyer to confirm the destination. Validate it against the selected network before ordering.',
                guide + '/data-bundles',
              ],
              [
                RotateCcw,
                'Prevent duplicates',
                'Assign one key per intent. Preserve it across retries and check the original order after a timeout.',
                guide + '/orders',
              ],
              [
                Activity,
                'Handle uncertainty',
                'Separate rejection from unknown supplier outcomes. Hold unresolved references for reconciliation.',
                guide + '/errors',
              ],
              [
                Webhook,
                'Process updates',
                'Plan to verify incoming events and ignore repeated deliveries of the same update.',
                guide + '/webhooks',
              ],
              [
                CheckCircle2,
                'Prepare for access',
                'Activate test access with your existing account. Keep credentials on your server.',
                guide + '/access',
              ],
            ] as const
          ).map(([Icon, title, desc, url]) => (
            <a key={url} href={url}>
              <Icon />
              <h3>
                {title} <ArrowRight />
              </h3>
              <p>{desc}</p>
            </a>
          ))}
        </div>
      </section>
      <section className="wrap split">
        <div>
          <h2>Plan your purchasing flow</h2>
          <p>
            A restricted prepaid balance would cover each confirmed purchase. Design for insufficient funds
            before a request reaches the supplier. Live orders and funding are unavailable.
          </p>
          <a className="try" href={guide + '/balances'}>
            Read balance guide <ArrowRight />
          </a>
        </div>
        <Rate />
      </section>
      <Closing />
    </>
  );
}
