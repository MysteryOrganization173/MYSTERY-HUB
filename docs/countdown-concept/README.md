# Mystery Countdown 3.7: creative redo concept (30 seconds)

Status: **concept for founder approval**. Nothing is uploaded, merged or shipped. The engineering from round 2
(server-authoritative Ghana midnight, late arrival, replay, player, immersive mode, reduced motion, lazy loading,
Cloudinary plan) is unchanged on this branch and is reused when the concept is approved.

## What the concept shows

The last 12 seconds of 2026 and the first 18 seconds of 2027, at TV/desktop size (1920×1080) and phone size (390×844).

| Time | Picture | Sound |
| --- | --- | --- |
| T−12 to T−10 | Final minute ring, seconds light | Orchestral trailer intro; distant city fireworks on the left |
| T−10 to T−1 | Ten gold segments, numerals, light gathers on the dial | Music builds, then a one-second breath |
| Midnight | Gold and white peony (footage) opening behind the dial, gold sweep, the 7 fills, warm wash | The music's drop and one big real shell with its outdoor echo |
| T+1 to T+18 | Champagne-gold palms, gold willows, a green-and-gold finale (footage), sparks synced to each burst, green halo on the dial | Deep shells, whistling shells, a New Year crowd, an escalating finale |

## Creative direction

- **Palette:** deep evergreen night instead of navy and violet. Champagne gold and ivory carry the light; silver arrives
  for New Year; berry and wine warm the Christmas horizon; Mystery green (#00A859) is kept for action and for one
  accent (the dial's halo after midnight), not spread everywhere. Tokens come from the Christmas homepage
  (`src/seasonal/christmas/home/christmasHome.css`).
- **Christmas:** the homepage's light strand and gold and berry baubles, berry glow on the horizon, "Christmas at
  Mystery Hub" tag in the homepage's kicker style.
- **Fireworks you see:** real fireworks footage, blended into the sky with screen blending so black becomes sky, each
  clip feathered on every edge and graded to champagne, gold and silver; plus a light particle layer whose bursts
  are placed at the onsets detected in the fireworks recording, so what you see and hear land together.
- **Fireworks you hear:** six real CC0 field recordings, layered (not synthesised). No compressor; one true-peak
  limiter at −1 dBTP that touches 1.3 ms of the 30 seconds.
- **Music:** a professionally produced orchestral piece whose drop lands exactly on midnight. Music and fireworks stay
  separate layers, as the page plays them (and as the music licences ask).

## Measured (concept mix)

Music −17 LUFS; fireworks after midnight −14 LUFS; whole mix −14.2 LUFS, peak −1.0 dBFS. The final seconds sit about
10 dB below midnight, so midnight is the loudest moment by design.

## Sources and licences

See `assets.json`: every asset with its page, author and licence, read on the asset's page on 2026-11-30 (simple
check, not legal review). Freesound recordings are all CC0. Music: Pixabay Content License. Footage: Mixkit Stock
Video Free License. AI-generated Pixabay tracks were excluded.

## How it was made

`scripts/countdown-concept/`: `mix.py` (mix from the downloaded originals), `events.py` (burst onsets for the
visuals), `index.html` (the concept page; everything is computed from one time value), `render.cjs` (frame-exact
render with Playwright; ffmpeg joins frames and the mix). Concept stills and recordings are in the project files
under `countdown-final/concept-v3/`.

## Limits

- I can't listen. The mix is balanced by measurement and by reading spectrograms; your ears are the real test.
- Browser rendering in the cloud lab, not a physical device.
- The concept page is a faithful sketch of the countdown's layout, not the production page. If approved, the palette,
  footage layer and new audio go into the real page (`src/countdown/`), keeping all existing behaviour.
