export interface MashupBenefits { minutes:number; mb:number; sms:number }
export interface MashupTicket extends MashupBenefits { id:string; priceMinor:number; available:boolean; validity:string|null }
export type MashupSort = 'All'|'Minutes'|'Data'|'Under GH₵50';
export const isMashup = (id:unknown):id is `mashup-${string}` => typeof id==='string' && id.startsWith('mashup-');
export const benefits = (p:MashupBenefits) => `${p.minutes} mins · ${p.mb} MB · ${p.sms} SMS`;
export function sortTickets(tickets:MashupTicket[], sort:MashupSort) {
  return tickets.filter(p=>sort!=='Under GH₵50'||p.priceMinor<5000).sort((a,b)=>
    (sort==='Minutes'?b.minutes-a.minutes:sort==='Data'?b.mb-a.mb:0) ||
    a.priceMinor-b.priceMinor || a.id.localeCompare(b.id));
}
