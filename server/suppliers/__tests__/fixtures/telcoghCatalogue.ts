// Sanitized authenticated 2026-12-04 evidence. Historical observations, never operational prices or mappings.
const mtn = [[1,1,390],[2,2,780],[3,24,1170],[4,32,1560],[5,4,1950],[6,5,2350],[8,7,3120],
 [10,26,3900],[15,42,5850],[20,44,7800],[25,45,9750],[30,46,11700],[40,47,15600],[50,48,19500],[100,49,39000]];
const airteltigo = [[1,13,385],[2,14,780],[3,78,1160],[4,79,1550],[5,80,1930],[6,81,2330],[7,82,2700],
 [8,83,3090],[10,84,3860],[15,85,5790],[20,86,7700],[25,87,9640],[30,88,11560],[40,89,15400],[50,90,19260],[100,91,38500]];
const telecel = [[5,8,1950],[10,9,3800],[15,72,5700],[20,73,7500],[25,74,9300],[30,75,10900],[40,76,14600],[50,77,18000]];
export const telcoghObservedProducts=Object.entries({mtn,airteltigo,telecel}).flatMap(([network,products])=>
 products.map(([size,id,cost])=>({
  product_id:id, network:network.toUpperCase(), name:`${size}GB`, package_size:id===8?'5':`${size}GB`, validity:'',price:(cost/100).toFixed(2),
 })));
export const telcoghCatalogueEvidence={status:'success',count:50,data:[
 ...telcoghObservedProducts,
 ...Array.from({length:11},(_,i)=>({product_id:10000+i,network:'OUT_OF_SCOPE'})),
]};
