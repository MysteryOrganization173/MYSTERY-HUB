import {SuccessBizHubClient} from '../server/suppliers/successBizHub/client.js';
import {SuccessBizHubProvider} from '../server/suppliers/successBizHub/provider.js';
import {validateAndNormalizeGhanaPhone} from '../server/utils/phone.js';
import {recipientVerification} from '../server/suppliers/recipientVerification.js';

// Operator supplies their consented test phone over stdin. The selector must come from
// the qualified catalogue; the beneficiary endpoint can be checked independently of ordering.
try {
  const selector=process.argv[2];
  if (!selector || !/^[a-zA-Z0-9_-]{1,128}$/.test(selector) || process.argv.length !== 3) throw Error();
  const chunks:Buffer[]=[];
  let size=0;
  for await (const chunk of process.stdin) {
    size+=Buffer.byteLength(chunk);if(size>64) throw Error();chunks.push(Buffer.from(chunk));
  }
  const phone=validateAndNormalizeGhanaPhone(Buffer.concat(chunks).toString('utf8').trim()).normalized;
  const client=new SuccessBizHubClient();
  if (!phone || !client.isConfigured()) throw Error();
  const evidence=await new SuccessBizHubProvider(client).checkBeneficiaryEligibility(phone,{offerSlug:selector});
  const {outcome,verificationSubmitted}=recipientVerification({recipient:phone,network:'mtn',offer:selector,provider:'success_biz_hub'},evidence);
  console.log(JSON.stringify({observedAt:new Date().toISOString(),outcome,verificationSubmitted}));
  if(outcome==='unknown')process.exitCode=1;
} catch {
  console.error('Check the authorized environment, verified offer slug and consented test input.');
  process.exitCode=1;
}
