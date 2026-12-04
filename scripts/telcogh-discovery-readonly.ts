import { TelcoghClient, TelcoghError, type TelcoghReadObservation } from '../server/suppliers/telcogh/client.js';

const args=process.argv.slice(2);
if(args.length && !(args.length===1&&args[0]==='--x-api-key')){
  console.error('Usage: node --import tsx scripts/telcogh-discovery-readonly.ts [--x-api-key]');
  process.exitCode=1;
}else{
  const auth=args.length?'x-api-key':'bearer';
  const observations:TelcoghReadObservation[]=[];
  const client=new TelcoghClient(process.env.TELCOGH_API_KEY||'',fetch,auth,entry=>observations.push(entry));
  const outcomes:Record<string,unknown>={};
  for(const endpoint of ['balance','products'] as const){
    try {outcomes[endpoint]={normalized:true,value:await (endpoint==='products'?client.catalogue():client.balance())};}
    catch(error){
      const failure=error instanceof TelcoghError?error.reason:'unavailable';
      outcomes[endpoint]={normalized:false,failure,schemaIssue:error instanceof TelcoghError?error.schemaIssue:undefined};
      process.exitCode=1;
      if(failure==='not_configured'||failure==='rate_limited')break;
    }
  }
  console.log(JSON.stringify({observedAt:new Date().toISOString(),auth,observations,outcomes},null,2));
}
