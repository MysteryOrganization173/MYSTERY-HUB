import { pathToFileURL } from 'node:url';
import { readSbhDataCatalogue } from '../server/services/sbhDataCatalogue.js';
export { readSbhDataCatalogue };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  readSbhDataCatalogue().then(result => {
    console.log(JSON.stringify(result, null, 2));
    const airteltigo = result.networks.find(n => n.network === 'airteltigo')?.packages.filter(p => p.productId);
    if (!result.granted || !result.available || !airteltigo?.length ||
      airteltigo.some(p => p.resolution !== 'exact_match')) process.exitCode = 1;
  }).catch(() => {
    console.error('SBH standard-data catalogue could not be verified. Check credentials, permissions and response format in the approved operator environment.');
    process.exitCode = 1;
  });
}
