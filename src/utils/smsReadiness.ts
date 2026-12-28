type Status = {
  sandbox: boolean;
  limits: { dailyCredits: number; autoDailyCredits: number; lowCreditThreshold: number };
  counts: Record<string,number>;
  usage?: {reserved: number; automatic: number} | null;
};
export function smsAllowances(status:Status) {
  const {limits,usage,counts,sandbox}=status;
  const mode=sandbox?'sandbox':'live';
  const issues=['expired','failed','not_delivered','prohibited','uncertain']
    .reduce((sum,state)=>sum+(counts?.[mode+':'+state]??0),0);
  const remaining=usage?Math.max(0,limits.dailyCredits-usage.reserved):null;
  const automatic=remaining!==null&&usage
    ?Math.max(0,Math.min(remaining,limits.autoDailyCredits-usage.automatic)):null;
  return {remaining,automatic,issues};
}
export function smsReviewBlocker(review:{
  unique:number; estimated:{segments:number}; credits:number|null; balanceAt:string|null; expiresAt:string; balanceCurrent:boolean;
},reserve:number,now=Date.now()) {
  if(!(Date.parse(review.expiresAt)>now))return 'Review expired. Close and review the audience again.';
  if(!review.unique)return 'No eligible recipients. Review the exclusions or choose another audience.';
  if(!review.balanceCurrent||review.credits===null||!review.balanceAt||!(Date.parse(review.balanceAt)>now-300_000))
    return 'Check current SMS credits before sending.';
  if(review.estimated.segments*review.unique+reserve>review.credits)
    return 'Insufficient SMS credits after the reserve. Reduce the audience or top up and check credits again.';
  return '';
}
