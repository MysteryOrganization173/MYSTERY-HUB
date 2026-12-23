import { ArkeselClient, arkeselConfig } from './arkesel.js';

export const developerOtpMessage =
  'Your Mystery Hub verification code is %otp_code%. It expires in 5 minutes. Do not share this code.';

export class OtpProviderError extends Error {
  constructor(public reason: 'configuration' | 'credit' | 'unavailable') {
    super('Verification SMS ' + reason);
  }
}

export function createDeveloperOtpProvider(http = fetch, env = process.env) {
  const config = () => arkeselConfig(env);
  const client = new ArkeselClient(config, http);
  function ready() {
    const c = config();
    return (
      env.DEVELOPER_OTP_ENABLED === 'true' &&
      !!c.key &&
      c.senderValid &&
      c.approved &&
      Number(env.DEVELOPER_OTP_MIN_MAIN_GHS) > 0 &&
      Number(env.DEVELOPER_OTP_MIN_MAIN_GHS) <= 10000 &&
      (env.NODE_ENV !== 'test' || http !== fetch)
    );
  }
  async function request(action: 'generate' | 'verify', body: object) {
    if (!ready()) throw new OtpProviderError('configuration');
    try {
      const response = await http('https://sms.arkesel.com/api/otp/' + action, {
        method: 'POST',
        redirect: 'error',
        headers: { 'api-key': config().key, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(6000),
      });
      if ([401, 403].includes(response.status)) throw new OtpProviderError('configuration');
      if (response.status === 402) throw new OtpProviderError('credit');
      const { code } = await response.json();
      if (action === 'generate' && ['1007', '1008'].includes(String(code)))
        throw new OtpProviderError('credit');
      if (action === 'generate' && ['1003', '1004', '1006'].includes(String(code)))
        throw new OtpProviderError('configuration');
      if (action === 'verify' && [200, 422].includes(response.status)) {
        if (String(code) === '1104') return 'wrong';
        if (String(code) === '1105') return 'expired';
      }
      if (response.ok && String(code) === (action === 'generate' ? '1000' : '1100')) return 'ok';
      throw new OtpProviderError('unavailable');
    } catch (err) {
      if (err instanceof OtpProviderError) throw err;
      throw new OtpProviderError('unavailable');
    }
  }
  return {
    ready,
    async send(phone: string, assertCurrent: () => Promise<void>) {
      if (!ready()) throw new OtpProviderError('configuration');
      const balance = await client.balance().catch(() => {
        throw new OtpProviderError('unavailable');
      });
      if (Number(balance.mainBalance.slice(4)) <= Number(env.DEVELOPER_OTP_MIN_MAIN_GHS)) {
        throw new OtpProviderError('credit');
      }
      await assertCurrent();
      await request('generate', {
        expiry: 5,
        length: 6,
        medium: 'sms',
        type: 'numeric',
        number: phone.slice(1),
        sender_id: config().sender,
        message: developerOtpMessage,
      });
    },
    verify(phone: string, code: string) {
      return request('verify', { number: phone.slice(1), code });
    },
  };
}

export const developerOtpProvider = createDeveloperOtpProvider();
