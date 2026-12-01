import { TelcoghClient, TelcoghError } from '../server/suppliers/telcogh/client.js';

// One operator-run sample. Fail on the first error; never send a purchase or disclose the raw envelope.
try {
  const args = process.argv.slice(2);
  if (args.length && !(args.length === 1 && args[0] === '--x-api-key')) throw Error('Invalid arguments');
  const client = new TelcoghClient(process.env.TELCOGH_API_KEY || '', fetch, args.length ? 'x-api-key' : 'bearer');
  const balance = await client.balance();
  const products = await client.products();
  console.log(JSON.stringify({observedAt: new Date().toISOString(), balance, products}, null, 2));
} catch (error) {
  console.error('TELCOGH discovery stopped:', error instanceof TelcoghError ? error.reason : 'invalid_invocation');
  process.exitCode = 1;
}
