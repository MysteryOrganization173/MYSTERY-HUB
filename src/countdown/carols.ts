/**
 * "Christmas classics": an optional list of famous vocal performances, played in YouTube's own visible player from the
 * artists' or their labels' official uploads (never downloaded, re-hosted, hidden or played as audio only; YouTube may
 * show ads on label uploads and the page does not interfere with them). The countdown never depends on it: the page
 * closes it before the final countdown (T-95 s) and midnight is always the page's own music, on the server's clock.
 *
 * Family and church appropriate: carols, Christian and gospel songs, choirs. No romantic Christmas pop (and not
 * "All I Want for Christmas Is You"). `confirmed`: the founder named the video, or its channel was checked by hand;
 * the others come from search results and are confirmed on YouTube before release.
 */
export interface Carol {
  id: string;
  title: string;
  artist: string;
  confirmed: boolean;
}

export const CAROLS: readonly Carol[] = [
  { id: 'TtRgKvLkLHM', title: 'Joy to the World (Live at St. John the Divine)', artist: 'Mariah Carey', confirmed: true },
  { id: '-Xo64Q2ucQ8', title: 'Joy to the World', artist: 'Pentatonix', confirmed: true },
  { id: 'BEJmP8T07JU', title: 'O Holy Night', artist: 'Mariah Carey', confirmed: false },
  { id: 'RsWUWzai8P8', title: 'O Holy Night', artist: 'Céline Dion', confirmed: false },
  { id: 'hJw-ey1DPRA', title: 'O Holy Night', artist: 'Josh Groban', confirmed: false },
  { id: '7r3VVMUhAxU', title: 'Joy to the World', artist: 'The Tabernacle Choir & Gabriel Trumpet Ensemble', confirmed: false },
  { id: 'o6-1r79tCow', title: 'Adeste Fideles (O Come, All Ye Faithful)', artist: 'Andrea Bocelli', confirmed: false },
  { id: 'cmm1gt_2SkQ', title: "Mary's Boy Child / Oh My Lord", artist: 'Boney M.', confirmed: false },
  { id: '-iZGh91-v7Y', title: 'Silent Night', artist: 'Michael Bublé', confirmed: false },
  { id: '7cSq8zlzwdU', title: 'Do You Hear What I Hear?', artist: 'Pentatonix & Whitney Houston', confirmed: false },
  { id: 'CO6OZIY-lYw', title: "O' Holy Night", artist: 'Home Free', confirmed: false },
];

export const YT_HOST = 'https://www.youtube-nocookie.com';
export const YT_API = 'https://www.youtube.com/iframe_api';
export const ytWatchUrl = (id: string) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
/** YouTube requires an embedded player of at least 200 x 200 CSS pixels. */
export const MIN_PLAYER = 200;
