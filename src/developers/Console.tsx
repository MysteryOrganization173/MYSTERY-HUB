import { Workspace, Requests } from './Workspace';
import { useEffect, useState, useRef, type FormEvent } from 'react';
import {
  LayoutDashboard,
  KeyRound,
  Activity,
  Wallet,
  Package,
  Webhook,
  Settings,
  ShieldCheck,
  ArrowRight,
  Check,
  Terminal,
  LogOut,
  RefreshCw,
  BookOpen,
  ChevronRight,
} from 'lucide-react';
import { type DeveloperProfile, previewTerms, previewVersion } from '../../shared/developerPreview';
import { AuthFields } from '../components/auth/AuthFields';
import { API_BASE_URL, loginOnServer, registerOnServer, logoutOnServer } from '../services/apiClient';
import {
  getActiveSessionToken,
  SESSION_TOKEN_STORAGE_KEY,
  USER_PROFILE_STORAGE_KEY,
} from '../utils/authStorage';
import { BUSINESS_CONFIG } from '../config/business';
import { guide, reference, sandbox, pricing, testGuide } from './routes';
import { Menu, Download, FileCode2, X } from 'lucide-react';
import './console.css';
import './phase31.css';

const format = (s: string | null) =>
  s ? new Date(s).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
async function api<T>(route: string, body?: unknown): Promise<T> {
  const token = getActiveSessionToken();
  if (!token) throw new Error('Sign in to continue.');
  const r = await fetch(API_BASE_URL + '/api/' + route, {
    headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    body: body ? JSON.stringify(body) : undefined,
  });
  if (token !== getActiveSessionToken()) throw new Error('Session changed. Reload the console.');
  const data = await r.json().catch(() => null);
  if (!r.ok || !data)
    throw Object.assign(new Error(data?.error || 'Service unavailable. Try again.'), {
      status: r.status,
      code: data?.code,
      requestId: data?.requestId,
    });
  return data;
}
function clearSession() {
  for (const s of [localStorage, sessionStorage]) {
    s.removeItem(SESSION_TOKEN_STORAGE_KEY);
    s.removeItem(USER_PROFILE_STORAGE_KEY);
  }
}
function signOut() {
  const token = getActiveSessionToken();
  clearSession();
  void logoutOnServer(token).finally(() => location.reload());
}
const sections = [
  ['overview', 'Overview', LayoutDashboard],
  ['playground', 'Playground', Terminal],
  ['keys', 'API keys', KeyRound],
  ['requests', 'Requests', Activity],
  ['balance', 'Purchasing balance', Wallet],
  ['ledger', 'Ledger', BookOpen],
  ['orders', 'Orders', Package],
  ['webhooks', 'Webhooks', Webhook],
  ['settings', 'Settings', Settings],
  ['admin', 'Developer admin', ShieldCheck],
] as const;
function Login() {
  const [signup, switchMode] = useState(false),
    [name, setName] = useState(''),
    [email, setEmail] = useState(''),
    [identifier, setIdentifier] = useState(''),
    [password, setPassword] = useState(''),
    [rememberMe, setRememberMe] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    fail('');
    try {
      const args = { identifier: identifier.trim(), password, rememberMe };
      const result = signup
        ? await registerOnServer({
            ...args,
            phone: args.identifier,
            name: name.trim(),
            email: email.trim() || undefined,
          })
        : await loginOnServer(args);
      clearSession();
      const storage = rememberMe ? localStorage : sessionStorage;
      storage.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(result.user));
      storage.setItem(SESSION_TOKEN_STORAGE_KEY, result.token);
      location.reload();
    } catch (e) {
      fail((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <div className="join wrap">
      <div>
        <div className="eyebrow">
          <Terminal />
          Developer console
        </div>
        <h1>
          One account.
          <br />
          <span>Test your integration.</span>
        </h1>
        <p>
          Use your Mystery Hub sign-in to create test keys and see requests from your server. Your retail
          account stays the same.
        </p>
        <a className="try" href={testGuide}>
          Explore the test API <ArrowRight />
        </a>
      </div>
      <form className="paper" onSubmit={submit}>
        <h2>{signup ? 'Create an account' : 'Sign in to Mystery Hub'}</h2>
        <AuthFields
          signup={signup}
          busy={busy}
          error={error}
          values={{ name, email, identifier, password, rememberMe }}
          changes={{
            name: setName,
            email: setEmail,
            identifier: setIdentifier,
            password: setPassword,
            rememberMe: setRememberMe,
          }}
          recover={() =>
            location.assign(
              BUSINESS_CONFIG.getGeneralWhatsAppUrl('I need help accessing my Mystery Hub account.'),
            )
          }
        />
        {error && (
          <p id="auth-error" role="alert">
            {error}
          </p>
        )}
        <button className="action primary" disabled={busy}>
          {busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}
          <ArrowRight />
        </button>
        <button
          type="button"
          className="try"
          disabled={busy}
          onClick={() => {
            switchMode(!signup);
            setPassword('');
            fail('');
          }}
        >
          {signup ? 'Already registered? Sign in' : 'New to Mystery Hub? Create an account'}
        </button>
      </form>
    </div>
  );
}
type Task = (job: () => Promise<void>) => void;
function Onboarding({ p, run, refresh }: { p: DeveloperProfile; run: Task; refresh: () => Promise<void> }) {
  const [code, set] = useState(''),
    [accepted, agree] = useState(false),
    [checked, check] = useState(false),
    [otp, enterOtp] = useState(''),
    [notice, announce] = useState(''),
    [remaining, setRemaining] = useState(p.sms?.resendIn ?? 0);
  useEffect(() => {
    const deadline = Date.now() + (p.sms?.resendIn ?? 0) * 1000;
    const tick = () => setRemaining(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [p]);
  const sms = p.sms;
  function sendSms() {
    run(async () => {
      announce('');
      try {
        await api('developers/verification/sms', {});
        enterOtp('');
        set('');
        check(false);
        announce('Code sent. Check your text messages.');
      } finally {
        await refresh();
      }
    });
  }
  function confirmSms(event: FormEvent) {
    event.preventDefault();
    run(async () => {
      try {
        await api('developers/verification/confirm', { code: otp });
      } finally {
        enterOtp('');
        await refresh();
      }
    });
  }
  return (
    <div className="join wrap">
      <div>
        <div className="eyebrow">
          <Terminal />
          Developer access
        </div>
        <h1>
          Set up your
          <br />
          <span>test environment</span>
        </h1>
        <p>Connect your server to virtual funds and simulated bundle orders.</p>
        <ol className="milestones">
          {['Sign in to Mystery Hub', 'Verify your phone', 'Accept preview terms'].map((item, i) => (
            <li key={item} aria-current={i === (p.verified ? 2 : 1) ? 'step' : undefined}>
              {i === 0 || (i === 1 && p.verified) ? <Check /> : '0' + (i + 1)} {item}
            </li>
          ))}
        </ol>
        {p.admin && (
          <a className="try" href="#admin">
            Developer admin
          </a>
        )}
        <button onClick={signOut}>
          <LogOut />
          Sign out
        </button>
      </div>
      <section className="paper">
        <div className="eyebrow">{p.name}</div>
        {p.suspended ? (
          <>
            <h2>Developer access suspended</h2>
            <p>Your retail account is separate. Contact support about this restriction.</p>
            <a className="try" href="/help">
              Get help
            </a>
          </>
        ) : !p.verified ? (
          <>
            <h2>Verify your contact</h2>
            {p.contact ? (
              <>
                <p>
                  Registered phone{' '}
                  <strong aria-label={`Phone ending in ${p.contact}`}>•••• {p.contact}</strong>
                </p>
                {sms?.available && sms.pending && (
                  <form className="issue otpForm" onSubmit={confirmSms}>
                    <label htmlFor="developer-otp">
                      Six-digit code
                      <input
                        id="developer-otp"
                        type="text"
                        name="otp"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        required
                        value={otp}
                        onChange={(e) => enterOtp(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                        onPaste={(e) => {
                          const digits = e.clipboardData.getData('text').replace(/[^0-9]/g, '');
                          if (digits.length === 6) {
                            e.preventDefault();
                            enterOtp(digits);
                          }
                        }}
                      />
                    </label>
                    <button className="action primary" disabled={otp.length !== 6}>
                      Verify code <ArrowRight />
                    </button>
                  </form>
                )}
                {sms?.available ? (
                  <button
                    className={sms.pending ? 'try' : 'action primary'}
                    disabled={remaining > 0}
                    onClick={sendSms}
                  >
                    {remaining > 0
                      ? `Resend in ${remaining}s`
                      : sms.pending
                        ? 'Resend code'
                        : 'Send verification code'}
                  </button>
                ) : (
                  <p>
                    SMS verification is temporarily unavailable. You can ask support to verify your phone.
                  </p>
                )}
                {notice && <p role="status">{notice}</p>}
                <details className="otpFallback">
                  <summary>Need help receiving a code?</summary>
                  <p>
                    Send the reference from your account phone in a direct WhatsApp conversation with Mystery
                    Hub Support.
                  </p>
                  {code && (
                    <>
                      <output>{code}</output>
                      <p>
                        Copy this reference into your message. It expires in two hours. Only send a reference
                        you requested yourself.
                      </p>
                      <a
                        className="try"
                        href={BUSINESS_CONFIG.contact.supportWhatsAppUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open WhatsApp support <ArrowRight />
                      </a>
                    </>
                  )}
                  {(p.pending || code) && (
                    <>
                      <button
                        className="action primary"
                        onClick={() =>
                          run(async () => {
                            await refresh();
                            check(true);
                          })
                        }
                      >
                        Check verification
                      </button>
                      {checked && (
                        <p role="status">
                          Still waiting for confirmation. Check again after support replies.
                        </p>
                      )}
                    </>
                  )}
                  <button
                    className={p.pending || code ? 'try' : 'action primary'}
                    onClick={() =>
                      run(async () => {
                        set((await api<{ code: string }>('developers/verification', {})).code);
                        check(false);
                      })
                    }
                  >
                    {p.pending || code ? 'Replace reference' : 'Get verification reference'}
                    <ArrowRight />
                  </button>
                </details>
              </>
            ) : (
              <>
                <p>Add a Ghana phone number in My Account on the storefront before continuing.</p>
                <a className="try" href="/">
                  Open Mystery Hub
                </a>
              </>
            )}
          </>
        ) : (
          <>
            <h2>Developer preview terms</h2>
            <p>Test access only · {previewVersion}</p>
            <ul>
              {previewTerms.map((term) => (
                <li key={term}>{term}</li>
              ))}
            </ul>
            <label className="accept">
              <input type="checkbox" checked={accepted} onChange={(e) => agree(e.target.checked)} />I accept
              these preview terms.
            </label>
            <button
              disabled={!accepted}
              className="action primary"
              onClick={() =>
                run(async () => {
                  await api('developers/activate', { accepted, terms: previewVersion });
                  await refresh();
                })
              }
            >
              Activate test access <ArrowRight />
            </button>
          </>
        )}
      </section>
    </div>
  );
}
function KeyList({
  p,
  manage,
}: {
  p: DeveloperProfile;
  manage?: (action: string, id: string, label: string) => void;
}) {
  return (
    <>
      {!p.keys.length && (
        <div className="quiet">
          <KeyRound />
          <h3>No keys created</h3>
          <p>Use a separate key for each application so you can revoke access individually.</p>
        </div>
      )}
      {p.keys.map((k) => (
        <div key={k.id} className="record">
          <div>
            <strong>{k.label}</strong>{' '}
            <span className="keyEnv">
              {k.environment} · v1 {k.environment === 'test' ? 'sandbox' : 'commercial'} access
            </span>
            <small>
              <code>{k.prefix}…</code> · {k.revoked_at ? 'Revoked ' + format(k.revoked_at) : 'Active'}
            </small>
            <small>
              Created {format(k.created_at)} · Last used {format(k.last_used_at)}
            </small>
          </div>
          {manage && !k.revoked_at && (
            <div className="keyActions">
              {(k.environment === 'live' && !p.liveIssuance ? ['Revoke'] : ['Replace', 'Revoke']).map((a) => (
                <button key={a} onClick={() => manage(a.toLowerCase(), k.id, k.label)}>
                  {a}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}
function Reveal({ secret, dismiss }: { secret: string; dismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [message, set] = useState('Copy secret');
  useEffect(() => {
    ref.current?.showModal();
    const timer = setTimeout(dismiss, 120000);
    const hide = () => ref.current?.close();
    window.addEventListener('pagehide', hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', hide);
    };
  }, []);
  return (
    <dialog className="reveal" ref={ref} aria-labelledby="secret-title" onClose={dismiss}>
      <h2 id="secret-title">Save your API key</h2>
      <p>
        Shown once for two minutes. Store it in your server’s secret manager. Keep it out of browser code,
        chat and source control.
      </p>
      <output>{secret}</output>
      <button
        className="action primary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(secret);
            set('Copied');
          } catch {
            set('Select and copy manually');
          }
        }}
      >
        {message}
      </button>
      <button className="try" onClick={dismiss}>
        Done
      </button>
    </dialog>
  );
}
function Keys({
  p,
  run,
  refresh,
  env,
}: {
  env: string;
  p: DeveloperProfile;
  run: Task;
  refresh: () => Promise<void>;
}) {
  const password = useRef<HTMLInputElement>(null);
  const [name, set] = useState(''),
    [secret, show] = useState('');
  function manage(action: string, id: string, label: string) {
    if (
      action !== 'create' &&
      !confirm('Immediately revoke ' + label + (action === 'replace' ? ' and issue a replacement?' : '?'))
    )
      return;
    run(async () => {
      const result = await api<{ secret?: string }>('developers/keys/' + action, {
        id,
        label,
        environment: env,
        password: password.current?.value,
      });
      if (password.current) password.current.value = '';
      set('');
      if (result.secret) show(result.secret);
      await refresh();
    });
  }
  return (
    <>
      <h2>{env === 'test' ? 'Test' : 'Live'} credentials</h2>
      {env === 'live' && !p.liveIssuance ? (
        <p>
          Live key issuance requires commercial approval and accepted Live terms. You can still revoke an
          existing key.
        </p>
      ) : (
        <>
          {env === 'live' && (
            <label className="issue">
              Password for live issuance and replacement
              <input ref={password} type="password" autoComplete="current-password" />
            </label>
          )}
          <p>
            Keep keys on your server. Each environment allows five active keys. Replacing a key immediately
            disables the previous one.
          </p>
          <form
            className="issue"
            onSubmit={(e) => {
              e.preventDefault();
              manage('create', '', name);
            }}
          >
            <label>
              Key name
              <input
                placeholder="e.g. Store staging"
                required
                maxLength={48}
                value={name}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            <button
              className="action primary"
              disabled={!name.trim() || p.keys.filter((k) => !k.revoked_at).length >= 5}
            >
              <KeyRound />
              Create {env} key
            </button>
          </form>
        </>
      )}
      {secret && <Reveal secret={secret} dismiss={() => show('')} />}
      <details>
        <summary>Permissions and safe rotation</summary>
        <p>
          A key acts on this account in{' '}
          {env === 'test' ? 'Test only, using virtual funds' : 'Live only, subject to purchasing controls'}.
          It can read balances and history, check recipients and submit orders. It cannot approve deposits or
          manage access. To rotate without downtime, create a separate key, switch your server, confirm its
          last use and revoke the old key.
        </p>
      </details>
      <KeyList p={p} manage={manage} />
      {env === 'test' && (
        <a className="try" href={testGuide}>
          Make your first authenticated request <ArrowRight />
        </a>
      )}
    </>
  );
}
function Events({ p }: { p: DeveloperProfile }) {
  return (
    <>
      <h3>Security history</h3>
      {p.events.map((e, i) => (
        <div key={i} className="record">
          <span>{e.action}</span>
          <small>{format(e.created_at)}</small>
        </div>
      ))}
    </>
  );
}
function Admin({ run }: { run: Task }) {
  const [list, set] = useState<{ user_id: string; name: string }[]>([]),
    [p, inspect] = useState<DeveloperProfile>();
  useEffect(() => {
    run(async () => set(await api('admin/developers')));
  }, []);
  function verify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    run(async () => {
      inspect(await api('admin/developers/verify', data));
      form.reset();
    });
  }
  return (
    <>
      <h2>Verify a sender</h2>
      <p>
        Use the actual sender number from the direct WhatsApp conversation. Confirm they requested developer
        access. Do not accept forwarded evidence, screenshots or a number supplied in the message.
      </p>
      <form className="issue" onSubmit={verify}>
        <label>
          Sender phone
          <input name="sender" type="tel" required />
        </label>
        <label>
          Contact reference
          <input name="code" required autoComplete="off" maxLength={24} />
        </label>
        <button className="action primary">Verify</button>
      </form>
      <h3>Inspect profile</h3>
      <form
        className="issue"
        onSubmit={(e) => {
          e.preventDefault();
          const id = new FormData(e.currentTarget).get('id');
          run(async () => inspect(await api('admin/developers/inspect', { id })));
        }}
      >
        <label>
          Customer ID
          <input name="id" required list="recent-developers" />
        </label>
        <datalist id="recent-developers">
          {list.map((u) => (
            <option key={u.user_id} value={u.user_id}>
              {u.name}
            </option>
          ))}
        </datalist>
        <button className="action">Inspect</button>
      </form>
      {p && (
        <>
          <h3>
            {p.name} · {p.id}
          </h3>
          <p>
            {p.suspended ? 'Suspended' : p.active ? 'Active' : 'Inactive'} · Verified {format(p.verified_at)}{' '}
            · {p.terms || 'No terms'} · Accepted {format(p.accepted_at)}
          </p>
          <button
            className="try"
            onClick={() => {
              if (
                confirm(
                  p.suspended
                    ? 'Restore developer access? Revoked keys will stay revoked.'
                    : 'Suspend developer access and permanently revoke all developer keys?',
                )
              )
                run(async () =>
                  inspect(await api('admin/developers/access', { id: p.id, suspended: !p.suspended })),
                );
            }}
          >
            {p.suspended ? 'Restore' : 'Suspend'} developer access
          </button>
          <KeyList p={p} />
          <Events p={p} />
        </>
      )}
    </>
  );
}
export function Console() {
  const [drawer, toggle] = useState(false);
  const [env, change] = useState('test');
  const [p, save] = useState<DeveloperProfile>(),
    [tab, select] = useState(location.hash.slice(1)),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [signed, sign] = useState(!!getActiveSessionToken());
  const running = useRef(false);
  async function refresh() {
    save(await api<DeveloperProfile>('developers/profile'));
  }
  async function run(job: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    wait(true);
    fail('');
    try {
      await job();
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 401) {
        clearSession();
        sign(false);
        save(undefined);
      } else if (err.status === 403) save(undefined);
      fail(err.message);
    } finally {
      wait(false);
      running.current = false;
    }
  }
  useEffect(() => {
    if (signed) void run(refresh);
    const sync = () => {
      toggle(false);
      select(location.hash.slice(1));
      if (location.hash === '#requests') void run(refresh);
      fail('');
      window.scrollTo(0, 0);
    };
    const storage = (e: StorageEvent) => {
      if (e.key === SESSION_TOKEN_STORAGE_KEY || !e.key) location.reload();
    };
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) location.reload();
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('storage', storage);
    window.addEventListener('pageshow', back);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('storage', storage);
      window.removeEventListener('pageshow', back);
    };
  }, []);
  useEffect(() => {
    if (error) document.querySelector('.console .warning')?.scrollIntoView({ block: 'center' });
  }, [error]);
  const visible = sections.filter(([key]) => (key === 'admin' ? p?.admin : p?.active));
  const active = visible.find(([k]) => k === tab.split('/')[0]) ?? visible[0];
  const keys = p?.keys.filter((k) => !k.revoked_at).length;
  return (
    <div className="console">
      {error && (
        <div className="wrap warning" role="alert">
          {error} {signed && <button onClick={() => run(refresh)}>Retry</button>}
        </div>
      )}
      {!signed ? (
        <Login />
      ) : !p ? (
        <div className="wrap band">
          {!error ? (
            <p role="status">Opening your workspace…</p>
          ) : (
            <>
              <a href="/">Manage your account on Mystery Hub</a>
              <button onClick={signOut}>Sign out</button>
            </>
          )}
        </div>
      ) : !active || (!p.active && tab !== 'admin') ? (
        <fieldset disabled={busy}>
          <Onboarding p={p} run={run} refresh={refresh} />
        </fieldset>
      ) : (
        <div className="desk wrap">
          <button
            className="workspaceToggle"
            aria-expanded={drawer}
            aria-controls="workspaceNav"
            onClick={() => toggle(!drawer)}
          >
            {drawer ? <X /> : <Menu />} Workspace <span>{p.name}</span>
          </button>
          <aside id="workspaceNav" data-open={drawer}>
            <div className="who">
              <span className="monogram">{p.name.slice(0, 1)}</span>
              <div>
                <strong>{p.name}</strong>
                <small>{p.active ? 'Developer' : 'Staff access'}</small>
              </div>
            </div>
            {!p.active && (
              <a className="try" href="#overview">
                Set up test access
              </a>
            )}
            <nav aria-label="Workspace" onClick={() => toggle(false)}>
              {(
                [
                  ['Workspace', ['overview', 'playground']],
                  ['Development', ['keys', 'requests', 'webhooks']],
                  ['Commerce', ['balance', 'orders', 'ledger']],
                  ['Account', ['settings', 'admin']],
                ] as const
              ).map(([name, ids]) => {
                const items = visible.filter(([key]) => ids.some((x) => x === key));
                return items.length ? (
                  <div key={name}>
                    <small>{name}</small>
                    {items.map(([id, title, Icon]) => (
                      <a key={id} href={'#' + id} aria-current={id === active[0] ? 'page' : undefined}>
                        <Icon />
                        {title}
                      </a>
                    ))}
                  </div>
                ) : null;
              })}
              <div>
                <small>Resources</small>
                <a href={guide}>
                  <BookOpen />
                  Documentation
                </a>
                <a href={reference}>
                  <FileCode2 />
                  API reference
                </a>
                <a href={testGuide + '#downloads'}>
                  <Download />
                  Downloads
                </a>
              </div>
            </nav>
            <button onClick={signOut}>
              <LogOut />
              Sign out
            </button>
          </aside>
          <fieldset disabled={busy} className="work" aria-busy={busy}>
            <div className="workTitle" data-env={env}>
              <div>
                <div className="eyebrow">
                  <Terminal />
                  {env === 'test' ? 'Test · Virtual funds' : 'Live · Commercial access'}
                </div>
                <h1>{active[1]}</h1>
              </div>
              <select aria-label="Environment" value={env} onChange={(e) => change(e.target.value)}>
                <option value="test">Test</option>
                <option value="live">Live</option>
              </select>
            </div>
            {active[0] === 'keys' ? (
              <Keys
                key={env}
                p={{ ...p, keys: p.keys.filter((k) => k.environment === env) }}
                run={run}
                refresh={refresh}
                env={env}
              />
            ) : active[0] === 'requests' ? (
              <>
                <button className="try" onClick={() => run(refresh)}>
                  <RefreshCw />
                  Refresh
                </button>
                <Requests rows={p.activity.filter((a) => a.environment === env)} />
              </>
            ) : (
              <Workspace key={tab + env} initialOrder={tab.split('/')[1]} tab={active[0]} env={env} api={api}>
                {active[0] === 'admin' && (
                  <details>
                    <summary>Inspect accounts and verify support references</summary>
                    <Admin run={run} />
                  </details>
                )}
                {active[0] === 'settings' && (
                  <>
                    <h2>{p.name}</h2>
                    <p>
                      Account {p.id} · Verified phone ending {p.contact}
                    </p>
                    <p>
                      Preview terms {p.terms} accepted {format(p.accepted_at)}.
                    </p>
                    <a className="try" href="/">
                      Manage your Mystery Hub account <ArrowRight />
                    </a>
                    <Events p={p} />
                  </>
                )}
              </Workspace>
            )}
          </fieldset>
        </div>
      )}
    </div>
  );
}
