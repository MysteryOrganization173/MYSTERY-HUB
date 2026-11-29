# Mystery Hub 3.7 · Mystery Countdown: the final experience

**Status:** built on branch `claude/project-thread-iqmma9` from `main` at `3bee064` (PR #160). The founder approved the playlist, the layouts, the player, the Ghana wording and the Midnight Dial on 29 November. The second round (section 1A) rebuilt the fireworks and extended the celebration. **Waiting for the founder's final celebration approval.** Nothing is merged, deployed or uploaded. Section 15 records the approval and release once they happen.

**What this release does not do.** It does not switch on Mystery Greetings or Mystery Gifts. It does not touch campaigns, services, Paystack, payments, prices, suppliers, refunds, SMS or broadcasts. It changes no production setting, secret, schema or environment variable. It adds one optional variable, `COUNTDOWN_MUSIC`, which is unset and changes nothing. No Cloudinary asset is uploaded until the founder approves the celebration. It buys no licence. It stays out of the Website Builder.

**How to read this report.** Four kinds of evidence are kept apart:

- **Implemented:** in the code on the branch.
- **Synthetic verification:** tests and a local production build in headless Chromium, with a controlled server clock.
- **Physical-device acceptance:** not done. Nothing here was tried on a real phone, tablet or television.
- **Verified production behaviour:** not yet. Nothing is deployed.

I cannot listen to audio. Every judgement about sound quality in this report is structural: loudness, peaks, timing and spectrum. The founder's audition is the real test of whether the music is good.

## 1. Founder feedback addressed

| Feedback | What changed |
|---|---|
| The synthesised ambient soundtrack sounds like a space simulator. It is too quiet and feels artificial. | Retired. The oscillator score (`score.ts`, `voices.ts`) is deleted. The new soundtrack is eleven solo acoustic piano recordings of traditional carols and New Year melodies. They are mastered to −16 LUFS, which is normal streaming loudness and about 4 dB louder than before. |
| The final ten seconds and midnight are underwhelming. | New sound design throughout: a piano build for the final minute, ten distinct second cues that climb in tension, and a midnight impact. The impact has a deep, controlled low end, golden fireworks across the stereo field, and the chorus of Auld Lang Syne. |
| The page looks the same on every screen. | Five composed layouts: phone, tablet portrait, landscape (laptop, desktop and TV, two columns), ultrawide, and a centred cinematic focus for the final minute and midnight. The dial and type scale with the screen's height as well as its width. |
| The page keeps saying Accra. | Ghana-wide wording throughout, said once where it helps rather than everywhere (section 9). The clock is unchanged: `Africa/Accra`, GMT, the server's time, and the target 1 January 2027 00:00 GMT. |

## 1A. Second round: the fireworks, a longer celebration, late arrivals and Cloudinary

The founder's audiovisual feedback of 29 November approved the music, layouts, player, wording and Dial, and asked for five things. This section is the summary. Sections 6 to 8, 11, 13 and 14 have the detail.

| Feedback | What changed |
|---|---|
| The fireworks sound excessively compressed, artificial and not powerful enough. | Diagnosed (below) and rebuilt from a physical model. Every firework is its own event, with its own launch, burst, crackle and echo, and the page no longer compresses them. |
| The celebration should last about 90 to 120 seconds, in five movements, before the Welcome 2027 playlist. | 105 seconds in the founder's five movements, with 79 fireworks of nine kinds. Auld Lang Syne now plays twice through, ending with a ringing final chord. Ode to Joy begins at 105 s. |
| The visual fireworks should be varied and recognisable, use TVs and immersive mode well, and stay light on phones. | Redrawn from the same list as the sound: nine shapes, three kinds of launch and depth. Every burst lands exactly when it is heard. |
| Visitors who arrive during the celebration should join it where it is. | They join at the right moment by the server's clock, never from the start. After it ends, the calm Welcome with a labelled *Replay midnight*. |
| Host the audio on Cloudinary. | Prepared in a versioned folder with one asset per format, plus a music off switch. The upload waits for the founder's approval. |

### Why the old fireworks sounded compressed and weak

Measured on the previous files and the page's audio graph:

1. **They were quieter than the music.** The effects stem measured −20.3 LUFS against the midnight music's −14.0. The fireworks sat about 6 dB under the piano.
2. **The page compressed them.** Its compressor had a −2 dB threshold, a 20:1 ratio and a 0.2 s release. It caught the summed peaks of every burst and pulled the whole mix down, so each burst "pumped" the music.
3. **Every burst was built the same way.** All 14 bursts used one recipe and one small shared reverb. Their median crest factor was 6.6 dB, where a real firework is a short, sharp peak over a quiet tail.
4. **The crackle was encoded too tightly.** Noise-like crackle at 96 kbps Opus smears into hiss.

### The new fireworks sound

All of it is in `scripts/countdown-music/fireworks.py`. Each firework is synthesised from what makes the real sound:

- **The launch:**
  - a mortar's thump;
  - a whistle, which climbs in pitch;
  - or a comet's hissing trail.
- **The burst:**
  - a shock wave (a sharp N-wave crack);
  - a deep boom with its octave;
  - the shell's body;
  - a low rumble.
  - Each is shaped by its distance: far shells are duller, quieter and more echoing. They are never delayed, so each one stays in sync with its burst on screen.
- **Afterwards:**
  - crackling stars (hundreds of tiny pops, thinning out);
  - or a willow's long sizzle.
- **The space:** each firework is placed in the stereo field, with its own echo from an open outdoor space (discrete reflections and a dark tail).
- **Groups:** shells are fired in groups, such as a pair either side, a fan of comets, a salute barrage or the finale, never as an unbroken stream.

**Mixed by loudness, not by peaks:**

- The music sits at −19 LUFS during the celebration.
- The fireworks' loud moments sit 3.5 LU above the music. Together they measure −16 LUFS, the same as the playlist.
- Only the sharpest cracks are held, at −2.5 dBFS, by a limiter that lets go within 40 ms. It acts for 1.6 s in all.
- One −1 dBTP safety limiter is shared by both stems. It acts by at most 1.9 dB, for 0.5 s in all.
- There is no compression.
- **The page's compressor is now a safety limiter:** −0.5 dB threshold, 1 ms attack, 80 ms release. The files already peak below it, so it rarely acts, and the visitor's volume setting is untouched.
- The effects are encoded at 128 kbps Opus.

| Measure | Before | Now |
|---|---|---|
| Fireworks against the music | about 6 dB quieter | loud moments 3.5 LU louder |
| Crest factor, median burst | 6.6 dB | 10.9 dB (18.3 dB at the 90th percentile) |
| Peak-to-loudness ratio, effects | not measured | 17.3 dB |
| Compression on the page | 20:1 from −2 dB | none (a −0.5 dB safety limiter) |
| Effects encoding | Opus 96 kbps | Opus 128 kbps |
| Fireworks | 14, about 16 s | 79 of nine kinds, 105 s |

**This is not the old audio turned up.** The fireworks were rebuilt, the music was brought down to make room for them, and the overall loudness is the same as the playlist.

**No recordings were used.** I looked for real firework recordings that could be licensed for this use, but the build machine cannot reach sound libraries such as Freesound, and no licence purchase is authorised. The sound is therefore entirely synthesised: there are no recording rights to clear and no attribution is owed for it. If the founder would rather have real recordings, two options are open:

- allow `freesound.org` in this environment's network settings and approve specific CC0 recordings to download; I would then blend them in as layers;
- or buy a licence.

### The celebration's five movements

| Movement | Time | Fireworks | Music |
|---|---|---|---|
| Impact | 0–10 s | The midnight chord and a deep salute at 0 s, then 10 more: chrysanthemums either side, crackle, a ring and a palm | Auld Lang Syne begins at 2.4 s in festive octaves over a marching bass |
| Festive | 10–30 s | 22, the busiest: a fan of comets at about 15 s and a salute barrage at 25 s | Octaves continue |
| Sustained | 30–60 s | 23, steadier: willows, rings, crossettes and crackle | The second time through, in warm thirds in G, from about 52 s |
| Relaxed | 60–90 s | 10, spaced out | Thirds continue, a little slower; sharing returns at 60 s |
| Closing | 90–105 s | 13: a comet fan, then the grand willow finale at 99.5 s | A broadening last phrase; the final chord at 99.5 s rings to 105 s |

After 105 s the Welcome 2027 playlist begins with Ode to Joy, faded in over 1.5 s. Ode to Joy never starts before the celebration ends (a test pins this).

**No irritating repetition.** No two moments repeat: every firework is a separate entry in one 105-second list. Groups are at most 7 bursts in any 2 seconds, and no gap is longer than 4 seconds (tests pin both).

### The visual fireworks

The canvas draws the same list the sound is made from (`src/countdown/fireworksShow.ts`, generated by `fireworks.py`). So every burst is seen exactly when it is heard, and its place on screen matches its place in the stereo field.

- **Nine shapes:**
  - peony;
  - chrysanthemum (with trailing stars and glitter);
  - willow (long golden trails that droop and hang);
  - ring (a tilted circle);
  - palm;
  - crossette (stars that split into four);
  - crackle;
  - salute (a small white flash point);
  - comet.
- **Three launches:** a mortar's ember, a whistle's wavering spark and a comet's bright tail.
- **Depth:** far shells are smaller and fainter.
- **Large screens:** bursts reach up to 1.25 times wider on wide screens and TVs, and the show spreads across the whole width. Immersive mode shows it over the dial with nothing else on screen.
- **Phones held upright:** the show spreads from the top of the screen to below the dial, with bursts a little larger.
- **Physics:** sparks slow in the air and then sink at a steady speed. Willows droop and hang instead of streaking off the screen.
- **No dangerous flashing:**
  - soft blooms that cover only a small circle;
  - at most three blooms begin in any second;
  - no full-screen flash.
- **Reduced motion:** no fireworks. Only the calm six-second moment.
- **Cost:** sparks scale with screen area up to a cap, and the canvas keeps its Full-HD pixel budget (section 13 F).

### Late arrivals and replay

- **Opening or returning during the celebration:**
  - the visitor joins it at the right moment, by the server's clock (`celebrationElapsed` in `audioPlan.ts`);
  - fireworks, effects and music all start from that point;
  - the midnight reveal is skipped, because that moment has passed;
  - the live event never restarts.
- **In its last 5 seconds, or after it:** the normal Welcome 2027, with **Replay midnight** (labelled "Replay · not live"). The replay plays the full 105 seconds from the start.
- **Audio never holds anything back.** The visuals follow the clock. The audio joins at the clock's position when it is ready, and is realigned if it drifts by more than 0.2 s.
- **Sharing** is hidden during the first 60 seconds of the live show. It returns at 60 s, or at once for a visitor who joins after that.

## 2. Creative direction

The page should feel warm and human, not futuristic. The approved Midnight Dial, the navy and champagne-gold palette, and the typography all stay. The sound is a quiet solo grand piano in a warm room, the kind of music people leave playing while they relax.

The occasion builds through the evening:

1. Christmas carols.
2. A turn toward the New Year.
3. Auld Lang Syne on New Year's Eve.
4. A focused final minute.
5. Ten seconds that become the main event.
6. A midnight that feels significant.
7. A calm, beautiful Welcome 2027 with Ode to Joy.

## 3. The music catalogue

**Where the music comes from.** No free recording library offered what the brief needed. The candidates were either non-commercial or no-derivatives Creative Commons, electronic rather than acoustic, or licensed in a way that forbids standalone public audio. Buying a licence was not authorised. So the recordings were made for Mystery Hub:

- **Melodies:** public-domain tunes.
- **Settings:** public-domain hymn settings from the Open Hymnal Project, ABC edition 2026.11 (<https://openhymnal.org/>, terms at <https://openhymnal.org/copying.html>).
- **Arrangements:** original solo-piano arrangements written in `scripts/countdown-music/pieces.py` and `arrange.py`. They cover the intros, a different texture for each verse, voicings, dynamics, pedalling, rubato, key changes and endings.
- **Piano:** each arrangement is played offline through the **Salamander Grand Piano V3** samples. These are a Yamaha C5 sampled by Alexander Holm at 16 velocity layers, licensed **CC BY 3.0**, which allows commercial use with attribution (<https://archive.org/details/SalamanderGrandPianoV3>).

No third-party recording is used. Nothing was downloaded from a streaming service. Nothing was bought.

| # | Track | Music | Character | Length | Opus | MP3 |
|---|---|---|---|---|---|---|
| 1 | Silent Night | Franz Xaver Gruber, 1818 | hushed, lullaby, rises a tone for the last verse | 2:40 | 2.33 MB | 3.14 MB |
| 2 | The First Noel | Traditional English carol | flowing, a four-part hymn verse in the middle | 2:40 | 2.33 MB | 3.17 MB |
| 3 | Away in a Manger | James R. Murray, 1887 | gentle waltz, music-box intro | 2:04 | 1.85 MB | 2.41 MB |
| 4 | What Child Is This? | Greensleeves, English traditional | minor-key, nostalgic | 2:16 | 1.98 MB | 2.68 MB |
| 5 | In the Bleak Midwinter | Gustav Holst, 1906 | reflective, the most spacious | 3:32 | 3.08 MB | 4.09 MB |
| 6 | O Come, All Ye Faithful | John Francis Wade, 1743 | warm, stately, fuller last verse | 3:16 | 2.88 MB | 3.84 MB |
| 7 | Angels We Have Heard on High | Traditional French carol | bright, the Gloria in octaves | 2:05 | 1.83 MB | 2.39 MB |
| 8 | Hark! The Herald Angels Sing | Felix Mendelssohn, 1840 | joyful, festive energy | 3:09 | 2.78 MB | 3.70 MB |
| 9 | Joy to the World | After Handel, arr. Lowell Mason, 1836 | celebratory, the bridge to New Year | 2:02 | 1.76 MB | 2.44 MB |
| 10 | Auld Lang Syne | Traditional Scottish melody | tender, then hopeful; harmony written for Mystery Hub | 3:19 | 2.97 MB | 3.88 MB |
| 11 | Ode to Joy | Ludwig van Beethoven, 1824 | uplifting, the New Year's first track | 2:30 | 2.19 MB | 2.96 MB |

**Why eleven, not 6 to 10.** Each season plays 6 to 9 of these tracks (section 5). The catalogue is the union of those seasons.

**O Holy Night was left out.** Its well-known settings and modern arrangements are not clearly public domain. The Open Hymnal setting is too sparse for a strong arrangement.

**Rights, part by part (brief §6).**

1. **Composition:** public domain. Every composer and arranger named above died more than 70 years ago, and every melody was published by 1906.
2. **Arrangement:**
   - The arrangements are new, written for Mystery Hub.
   - The underlying hymn settings were published before 1929, by people who died more than 70 years ago, with one exception.
   - **That exception:** the Open Hymnal setting of *Angels We Have Heard on High* is by Edward S. Barnes (1887–1958). Ghana's copyright term is the author's life plus 70 years, so his harmony is protected there until the end of 2028.
   - **So that track uses only the traditional melody.** Its harmony was written for Mystery Hub, and the track was re-rendered. A test pins this (`ANGELS_CHORDS`).
   - Auld Lang Syne also uses harmony written here.
3. **Recording:** made by Mystery Hub's own renderer from the CC BY 3.0 samples. No recording by anyone else is used.
4. **Adaptation:** the work is new, and CC BY 3.0 allows adapting the samples.
5. **Hosting:** CC BY 3.0 and public domain both allow public streaming from any host, including a CDN, if attribution is shown.

**Attribution** is shown in the player's *Music credits* panel and recorded in the manifest: "Piano: Salamander Grand Piano V3 by Alexander Holm, licensed CC BY 3.0. Arranged and recorded for Mystery Hub."

**Manifest:** [`docs/countdown-music/manifest.json`](countdown-music/manifest.json), generated by `scripts/countdown-music/manifest.py`. For every track and cue it records:

- title, composer and performer;
- source, source URL and licence for each part;
- attribution and permitted use;
- format, codec, duration and bytes;
- modifications;
- loudness and true peak.

A test checks that the manifest agrees with the player's own list.

**Not legal advice.** This rights analysis was done carefully, but it has not been reviewed by a lawyer. If the founder wants certainty for a commercial site, a short review by a Ghanaian IP lawyer is the right step, especially of the hymnal settings.

## 4. Formats and sizes

- **Mastering:** each track is rendered at 48 kHz in stereo, with a convolution room. Each is mastered to −16 LUFS integrated, with a true-peak ceiling of −1 dBTP. Measured true peaks are −1.2 to −2.9 dBTP.
- **Delivery:** two formats per file.
  - **Opus in WebM** at a 96 kbps target (117 kbps actual, because Opus spends more on piano transients) for browsers that play it.
  - **MP3 VBR V2** (about 157 kbps) for the rest, notably older iPhones.
  - The page asks the browser which one it can play (`pickFormat`).
- **Why this rate:** 96 kbps Opus is generally regarded as transparent for solo piano, and quality was put ahead of size, as the brief asks. The rates were not compared by ear, because I cannot listen. If the founder hears compression artefacts, the files can be re-encoded higher without any code change.

| What | Opus (WebM) | MP3 |
|---|---|---|
| One track (average; range) | 2.36 MB (1.76–3.08) | 3.16 MB (2.39–4.09) |
| An hour of continuous listening | about 53 MB | about 70 MB |
| Second cues, fetched in the final hour (countdown sounds on) | 0.31 MB | 0.34 MB |
| Midnight effects, streamed from T−60 s (countdown sounds on; 128 kbps Opus) | 2.12 MB | 3.23 MB |
| Final-minute build (only with music on) | 0.85 MB | 1.11 MB |
| Midnight music (only with music on) | 1.57 MB | 1.98 MB |
| **One visit with sound on, from the final minute through the celebration** | **4.85 MB** | **6.66 MB** |
| **Total storage, all files, both formats** | 30.8 MB | 41.4 MB, **72.2 MB together** |

**Total storage is not what a visitor downloads.** A visitor downloads one format, one track at a time, and only after tapping *Play music*.

## 5. Playlist behaviour

**The seasons.** They follow the Ghana date from the server's clock, never the device's (`seasonFor`):

| When | Playlist |
|---|---|
| until 26 December | 9 Christmas carols, Silent Night first |
| 27–30 December | the turn: Joy to the World, Auld Lang Syne, Hark!, Ode to Joy and carols (9) |
| 31 December | New Year's Eve: Auld Lang Syne first, then Ode to Joy and the brighter carols (8) |
| the final hour | Auld Lang Syne, Silent Night, In the Bleak Midwinter, Ode to Joy (4, quieter) |
| 1–7 January | New Year: Ode to Joy first (6) |
| from 8 January | Auld Lang Syne and Ode to Joy |

**The player** (`Player.tsx`):

- **Hidden until the visitor taps *Play music*.**
- **Controls:**
  - play/pause, previous and next;
  - the current title, its season and its place in the list ("Christmas · 3 of 9");
  - volume;
  - shuffle;
  - *Countdown sounds* on or off, separately from the music;
  - *Turn sound off*;
  - music credits.
- **Phones:** one compact bar at the bottom (play, title, next). The rest sits behind *More*.
- **760 px and wider:** a two-row card.
- **Immersive view:** a small, quiet pill.

**Behaviour:**

- **Off by default.** Nothing plays from a shared link. Sound starts only from the tap.
- **Autoplay refusals are reported honestly.** "This browser didn't allow sound. Tap play to try again."
- **Remembered in this browser only:** countdown sounds on or off, volume and shuffle. The key is `mh-countdown-sound-v1`, and nothing personal is stored. Music itself always waits for a tap.
- **Tracks advance by themselves** with a 2.5 s crossfade.
- **Shuffle never plays the same track twice in a row** and avoids the most recent half of the list. *Previous* restarts the track after 4 seconds, as players usually do.
- **Failures:**
  - a failed track is skipped;
  - three failures in a row turn the music off for the visit, with a note;
  - countdown sounds carry on regardless.
- **Hidden page:** everything pauses when the page is hidden, and resumes on return if the browser allows. If it doesn't, the note says so.
- **Leaving the page:** everything stops, and the audio graph is closed when the page goes.
- **No extra permissions.** No notification, location or other permission is requested.

## 6. Audio delivery

- **Not in the JavaScript.** The recordings are separate files on Cloudinary, under `mysteryhub/countdown-audio/v2/` (section 14). The folder is versioned, so a file never changes once published.
- **Nothing before the tap.** Before the tap, no audio element, audio context or audio file exists.
- **The sound code is its own download, too.** The player, the controller and the music list (about 7.8 KB compressed) load only when the visitor reaches for **Play music** (hover, keyboard focus or the press itself), so the countdown's own code is the same size as before it had music. The tap unlocks audio straight away (`audioUnlock.ts`), so phones accept it even while the code is still arriving; the music then starts from wherever the clock is.
- **One track at a time.** After the tap:
  - the current track loads;
  - the next one is fetched 30 seconds before the current one ends (never with Data Saver on, when it simply loads as it starts);
  - the two decks crossfade.
- **The countdown's own sounds:**
  - The second cues (0.3 MB) are fetched once the final hour begins, or for a replay, and decoded once.
  - The midnight effects last 109 seconds. Decoded, they would take about 42 MB of memory, so a fourth audio element streams them instead.
  - That stream starts loading at T−60 s and plays from the clock's position. It keeps playing if the music is paused.
- **Volume** runs through Web Audio, so it works on iPhones too. They ignore an audio element's own volume.
- **A safety limiter** guards the sum of all four decks (−0.5 dB, 1 ms attack, 80 ms release). It replaces the old compressor, which squashed the fireworks (section 1A). The files are mastered below it, so it rarely acts.
- **Slow or failed audio never holds the countdown back.** Late audio joins at the moment the clock calls for. Audio that never arrives stays silent while the visuals carry on.

**The files live on Cloudinary**, as the founder chose on 29 November (section 14).

## 7. The countdown's sound design

All of it is original (`scripts/countdown-music/cues.py`). The piano notes are Salamander samples. The impacts, risers and fireworks are synthesised here, with no samples.

- **Final minute (T−60 to midnight):**
  - At T−62 the playlist fades over 4 seconds.
  - The build begins: a piano at 120 bpm, so every bar is two seconds.
  - It moves from a soft pulse to a held dominant tremolo, and hints at the Auld Lang Syne motif that midnight resolves.
  - A visitor who arrives late joins it where the clock is.
- **Final ten seconds:**
  - Ten cues, one per visible second, each different.
  - Each pairs a warm low impact with a piano octave that climbs the dominant chord.
  - The last three gather with a reversed swell.
  - Peaks rise from −11 to −5.5 dBTP across the ten, so tension grows without the last one being loud.
  - Each cue starts when the page shows its second, from where that second already is. The clock leads.
  - The last cue gives way, with a 60 ms fade, as midnight lands.
- **Midnight (105 seconds, two stems that start together; section 1A):**
  - **The effects stem:** a full-keyboard F major impact chord and a deep salute, then 79 fireworks in five movements, in an open outdoor space.
  - **The music stem:** Auld Lang Syne twice through, first in festive octaves over a marching bass and then in warm thirds in G. A broadening last phrase leads to the final chord, which rings out.
  - With music off, the effects still play. With countdown sounds off, the music still plays.
  - At T+105 s the New Year playlist begins with Ode to Joy.

**Measured on the previews** (`previews.py`, which mixes them with the page's own timings):

| Preview | Integrated loudness | True peak |
|---|---|---|
| Final ten seconds (T−13 to T+12) | −14.5 LUFS | −1.2 dBTP |
| Complete midnight (T−70 to T+140) | −16.5 LUFS | −1.2 dBTP |
| Fireworks without music (T−12 to T+112) | −18.6 LUFS | −1.3 dBTP |

There is no clipping anywhere.

## 8. The visual sequence

- **Final minute:**
  - The page moves to a centred focus layout on every screen.
  - Sharing steps back, leaving only the way home.
  - The sky deepens.
  - The seconds sit large inside the dial.
- **Final ten seconds:**
  - Very large numerals in the dial, one gentle entrance each.
  - The title steps aside.
  - The ten gold segments go out one by one.
- **Midnight (105 seconds, `CELEBRATION_SECONDS`):**
  - A light reveal blooms behind 2027.
  - The ring sweeps to full, with 12 rays and 28 sparks.
  - The outlined 7 fills with light.
  - **Golden fireworks** are drawn on one canvas over the whole screen. There are 79 of nine kinds, each landing exactly when its sound does, because both come from the same list (`SHOW` in `fireworksShow.ts`, generated by `fireworks.py`; section 1A).
  - The kicker reads "Afehyia pa! · Happy New Year". Sharing is hidden for the first 60 seconds.
  - The show ends by itself at 105 s, when its last spark fades.
- **How the fireworks stay light:**
  - The positions are worked out from time rather than stepped frame by frame, so a slow device never falls behind.
  - The particle count scales with the screen up to a cap.
  - The canvas has a pixel budget of one Full-HD screen (up to 1.5× on phones). A 4K screen draws the sparks at half resolution and the browser scales them up; at full 4K resolution the show made the page's main thread about three times busier in the lab.
  - The fireworks code loads during the final minute, or when **Replay midnight** is pressed, never with the page.
  - The random generator is seeded, so every visit and every recording draws the same show.
  - Nothing flashes.
- **After:** a calm Welcome 2027 with the lit dial, warm wishes, New Year sharing, **Replay midnight** (labelled "Replay · not live"), the way home, and Ode to Joy.
- **Reduced motion:** no fireworks and no animation. The celebration is a calm 6-second moment, and everything stays readable.

## 9. Location wording

The founder's examples are followed. Ghana is said once where it helps, and the time zone is explained once:

| Before | Now |
|---|---|
| Accra · Ghana time | **Ghana · GMT** |
| Midnight · Accra (dial caption) | **Midnight · Ghana** |
| Midnight in Accra is on its way… | **Midnight is on its way…** |
| New Year's Eve · Accra | **New Year's Eve** |
| Checking the time in Accra… | **Synchronising the countdown…** |
| We can't confirm the time in Accra right now | **We can't synchronise the countdown right now** |
| New Year's Day · Accra / 3 January 2027 · Accra | **New Year's Day · 2027** / **3 January 2027** |
| 2027 began here (commemorative) and "2027 began in Accra" (title) | **Welcome to a beautiful 2027** |
| Midnight, 1 January 2027 · Accra time (GMT) | **Midnight, 1 January 2027 · GMT** |
| Time until 2027 in Accra (timer label) | **Time until 2027** (its sentence ends "…, Ghana time.") |
| Announcements "…in Accra." | "It's New Year's Eve." / "Happy New Year! Welcome to 2027." |
| Link preview "Midnight in Accra" | "Midnight in Ghana", with a new image file (v2), so cached previews refresh |
| Greetings card "Until 2027 in Accra" | "Until 2027" |

The warm sharing words from PR #160 are unchanged. The canonical URL is unchanged.

Nothing asks for location, and nothing guesses a city. A test checks that no visible string in the countdown says Accra.

## 10. Responsive design

The CSS has one scale unit, `--s`, that follows the screen. It is 1 px on phones. It grows with the viewport's width on tablets. On landscape screens it follows the smaller of width/1440 and height/900, which is what keeps a 1366 × 768 laptop from scrolling.

- **Phones:**
  - The compact single column is kept.
  - The player is a slim bar at the bottom, clear of the home indicator.
  - Landscape phones and short screens have their own tightening.
  - The rotating seconds light was rebuilt as a slim arm. The old full-square layer's corners stuck out and caused the five "horizontal overflow" failures that had been reported since 3.7.1.
- **Tablet portrait:** a larger dial (up to about 60% of the width), more generous type, and a two-row player card.
- **Landscape at 1000 × 600 and larger** (tablet landscape, laptops, desktops, TVs):
  - A two-column composition: words, timer and sharing on the left, a large dial on the right.
  - A short-laptop variant for heights up to 820 px.
  - A wider frame on ultrawide screens.
- **Final minute and midnight:** every size switches to a centred cinematic column, with the dial at up to 62% of the height.
- **Immersive (full screen, optional):** chrome and sharing hide, the player shrinks to a pill, and the dial and numerals fill the screen.

Screenshots of every required size are in section 13.

## 11. Timing and synchronisation

**The server-authoritative clock is unchanged** (`src/greetings/countdown.ts`). All 3.7.1 timing tests still pass unweakened, and the timing pins in `mysteryCountdown371.test.ts` are kept.

**Audio follows the clock:**

- The page tells the sound controller what it shows each time the shown second changes.
- Every sound starts at the offset that moment calls for.
- Nothing about midnight waits on audio.

**Handled:**

- **Late arrival:** joins the build, or the celebration, where it is (section 1A).
- **Hidden tab:** pauses, and the clock re-checks on return.
- **Sleep across midnight:** the clock confirms with the server. Music waits during "Synchronising" and never guesses.
- **Device clock changed:** the count stays the server's.
- **Failed audio:** silence while the visuals carry on.
- **Refused autoplay:** said plainly.
- **Replay:** labelled, with the effects fetched for it. Afterwards the paused track resumes.
- **One live celebration per page load, never restarted.** Someone who arrives during it joins at the right moment; someone who arrives after it gets the calm Welcome and *Replay midnight*.

## 12. Accessibility

- Every control has a real label: *Play music*, *Pause music*, *Next track*, *Previous track*, *More sound controls* (aria-expanded), and *Turn sound off*.
- *Shuffle* and *Countdown sounds* are toggle buttons (aria-pressed).
- The volume slider announces a percentage.
- The track title is announced politely when it changes.
- Stage announcements happen once per stage, never every second.
- The timer has a minute-precision sentence that is read on demand.
- Keyboard order and visible focus are checked in the browser regression.
- Full screen has an accessible exit, and Escape works.
- Reduced motion is honoured, and nothing flashes or strobes.
- Sound and fireworks are optional extras. The countdown makes sense without them.

## 13. Evidence (synthetic)

**Round 2 (the celebration, 29 November)** is in the project files under `countdown-final/celebration-v2/`. These are the five full-length previews the founder asked for:

1. `previews/1-final-ten-seconds.mp3`: T−13 to T+12.
2. `previews/2-fireworks-without-music.mp3`: T−12 to T+112, all 79 fireworks.
3. `previews/3-complete-midnight.mp3`: T−70 to T+140. It covers Auld Lang Syne, the build, the ten seconds, the whole celebration and Ode to Joy from T+105.
4. `video/4-tv-celebration-1920x1080.mp4`: a 1920 × 1080 screen, captured at 1280 × 720, T−75 to T+125.
5. `video/5-phone-celebration-390x844.mp4`: T−75 to T+125.

Also in that folder:

- `video/phone-effects-only-390x844.mp4`: music paused, countdown sounds on, T−16 to T+124.
- `audio/`: the two midnight stems and their timeline.
- `cloudinary-upload/`: the 30 files for the upload, with their checksums (section 14).

**What the recordings showed:**

- **Every recording ran without page errors.** Every audio request went to the versioned Cloudinary addresses, answered by the local stand-in (section 14).
- **One layout fault, found in the first TV recording and fixed.** On laptops, desktops and TVs, the share buttons return at 60 s while the centred midnight layout is still showing. With the player open as well, the dial grew under the title and over the buttons, by up to about 240 px on a 4K screen. A replay with its button had the same fault, which round 1 already had but did not record on a wide screen.
  - **The fix:** the dial now takes only the height that is left beside the actions and the player, and shrinks smoothly when they appear. The fine print is hidden while the fireworks play.
  - **Checked:** at eight laptop, desktop and TV sizes and a phone held sideways, live and replay, with and without the player, nothing overlaps or scrolls. A browser regression check now pins this.
  - The TV recording was made again after the fix.

The round 1 files below are kept for reference. Their midnight is the earlier, shorter one.

- **A. Playlist audition:** `previews/audition.mp3` (29 minutes, all eleven tracks in order with the player's 2.5 s crossfade). The single tracks are in `audio/playlist/`.
- **B. Final ten seconds:** `previews/final-ten-seconds.mp3` (T−13 to T+5) and `previews/effects-only.mp3` (the same moment with music off).
- **C. Midnight:** `previews/midnight-transition.mp3`, from T−70 to T+80. It covers Auld Lang Syne fading at T−62, the build, the ten seconds, the celebration, and Ode to Joy from T+25.
- **D. Audiovisual recordings with the page's real audio:**
  - `video/midnight-mobile-390x844.mp4`
  - `video/midnight-tv-1920x1080.mp4` (T−75 to T+43: the final minute, the ten seconds, midnight, the whole celebration and the settled Welcome)
  - `video/final-ten-effects-only-390x844.mp4` (music paused, countdown sounds on)
  - They were recorded from a local production build in headless Chromium, with a controlled server clock. The audio is the page's own output, captured beside the speakers inside the browser.
- **E. Responsive screenshots:** `screens/`, 13 sizes × 8 states plus the open player, and the full-screen view at phone, laptop, Full-HD and 4K sizes. Phones and tablets are captured at 2×.
  - **No horizontal overflow at any size or state.**
  - The 1366 × 768 laptop, every landscape size and every TV fit without scrolling in all states.
  - The final minute, the final ten seconds and the celebration fit on one screen at all 13 sizes.
  - On phones and the portrait tablet, the calm states (weeks before, the eve, the final hour, Welcome) scroll down to the sharing buttons and fine print. The title, dial and time are on the first screen.

The audition page (a private link in the founder's thread) gathers A to E in one place: the eleven tracks with "Play all in order", the three moments, the three recordings and the screenshots by state and size. The screenshots in `screens/` are WebP copies (at most 1,920 px wide).

The recordings are real time. The phone recordings captured 43 to 50 frames a second; the Full-HD one about 17, because the build machine has no graphics chip, so its motion is less smooth than the page's.

**F. Performance (lab, `lab/`).** Same method as 3.7.3 (`scripts/reviewPerformance373.cjs`: 390 px phone, 4× CPU slowdown, 1.6 Mbit/s, 150 ms round trip, cold cache, median of 5), this build against the live `main` build, back to back, twice.

| /countdown loading | Live (`3bee064`) | This build |
|---|---|---|
| Largest contentful paint (two rounds) | 1,732 / 1,640 ms | 1,680 / 1,708 ms |
| First contentful paint | 1,500 / 1,408 ms | 1,464 / 1,472 ms |
| JavaScript | 88.7 KB, 16 files | 88.7 KB, 16 files |
| CSS | 32.9 KB | 34.9 KB |
| Layout shift (CLS) | 0.007 | 0.032 |

- **Loading is level with live.** An earlier version of this build was about 150 ms slower, because the player and fireworks loaded with the page. They now load on demand (sections 6 and 8), and the countdown's own code is back to its live size.
- **Layout shift** is still inside the "good" limit of 0.1. It comes from the phone's opening sentence rewrapping from three lines to two when the web font arrives.
- **Other pages** (home, Greetings) don't load any countdown code and measured the same as live.

**Running cost, sound off and on** (`node scripts/reviewCountdownFinal.cjs cost`, median of 3). It covers the page's main-thread time and its frames while it runs in real time:

| Moment | Screen | Live, sound off / on | This build, sound off / on |
|---|---|---|---|
| An ordinary evening (20 s) | Phone, 4× CPU | 9.5% / 8.9% busy, 60 fps | 5.8% / 6.9% busy, 60 fps |
| T−12 s to T+20 s (ten seconds, midnight, fireworks) | Phone, 4× CPU | 11.3% / 11.9% busy, 60 fps | 23.5% / 24.7% busy, 59 fps |
| The same | Full HD | 2.0% / 2.1% busy, 47 fps | 9.6% / 8.6% busy, 36 / 33 fps |
| The same | 4K | 1.2% / 1.2% busy, 36 fps | 3.3% / 3.4% busy, 13 fps |

- **Phones** keep 60 frames a second through midnight. The extra main-thread time is the fireworks being drawn; live had no fireworks.
- **Large screens in this lab** are limited by the machine, not the page's code. There is no graphics chip, so the browser composites the full-screen fireworks layer in software. With the fireworks left out, the 4K screen ran at 34 fps, like live. Capping the canvas at Full-HD resolution cut the 4K main-thread time about threefold, from 9.8% to 3.3%. Real TVs and computers composite on a graphics chip, **but none was available to confirm this.**
- **Sound** adds little main-thread time, because decoding and mixing run off the main thread. With music on, the page fetched one track (1.7 MB) on an ordinary evening, and the four final-hour files (1.7 MB) around midnight. The memory used by the page's scripts stayed between 4 and 5.5 MB in every case.

**Round 2: the busiest stretches of the 105-second show** (median of 2). Each run joins the celebration at the right moment, then measures:

- **festive:** joined at T+20 s, measured for 20 s, covering the salute barrage;
- **finale:** joined at T+86 s, measured for 18 s, to the last spark.

| Stretch | Screen | Sound off | Sound on |
|---|---|---|---|
| Festive | Phone, 4× CPU | 36.8% busy, 60 fps | 30.7% busy, 60 fps |
| Finale | Phone, 4× CPU | 44.0% busy, 60 fps | 48.4% busy, 60 fps |
| Festive | Full HD | 16.1% busy, 35 fps | 13.7% busy, 24 fps |
| Finale | Full HD | 24.1% busy, 35 fps | 21.0% busy, 26 fps |
| Festive | 4K | 3.1% busy, 6 fps | 2.8% busy, 5 fps |
| Finale | 4K | 4.3% busy, 6 fps | 4.0% busy, 5 fps |
| T−12 s to T+20 s, for comparison with round 1 | Phone, 4× CPU | 29.2% busy, 59 fps | 33.3% busy, 59 fps |

- **Phones keep 60 frames a second through the whole show.** The finale is the busiest moment, at under half of a 4×-slowed phone's main thread. The memory used by the page's scripts stayed under 7 MB.
- **Large screens in this lab are limited by the machine, as in round 1.** The build machine has no graphics chip, so every frame of a full-screen show is composited in software.
  - On the 4K screen the page's main thread was almost idle (3 to 4%).
  - With the fireworks left out, the same stretch ran at 50 fps in 4K and 55 fps in Full HD.
  - So the cost is the software compositing of the full-screen fireworks, not the page's code.
  - A real TV composites on its graphics chip, **but none was available to confirm this.**
- **Sound on fetched** the countdown sounds and the midnight music as they were needed. That came to 3.7 MB for a visitor who joined at T+20 s, and 4.85 MB from T−20 s to T+20 s, as section 4 expects.

**These are browser emulation only.** No physical phone, tablet or television was used. The brand mark in the screenshots is a local copy, because the sandbox cannot reach Cloudinary.

## 14. Hosting: Cloudinary (founder decision, 29 November)

**Where:** cloud `da6oeat7m` (Free plan), folder `mysteryhub/countdown-audio/v2/`, uploaded as `resource_type: video`.

**One asset per format**, so one upload can never overwrite the other:

- public ID `mysteryhub/countdown-audio/v2/webm/<id>` for Opus;
- public ID `mysteryhub/countdown-audio/v2/mp3/<id>` for MP3.

That makes 30 files, 72 MB in all. The largest is 4.1 MB, and the plan allows up to 100 MB per file.

**URL:** `https://res.cloudinary.com/da6oeat7m/video/upload/mysteryhub/countdown-audio/v2/<format>/<id>.<format>`. The file is delivered as it was uploaded, with no transformation. `music.ts` builds these URLs (`audioUrl`), and the manifest records each one's public ID, URL, size and SHA-256.

**Status:** all 30 files are staged in this layout. **Nothing is uploaded yet.** The founder authorised the upload once the celebration is approved.

**How the upload will be done:** each upload is signed through the Cloudinary connector, then posted to `api.cloudinary.com`. This environment's network does not allow that host yet. The founder can allow it in the environment's network settings, or the upload can run from another machine with the same commands.

**Checks after upload**, against the live URLs:

- `Access-Control-Allow-Origin` present (Web Audio needs CORS);
- byte ranges: `206 Partial Content` with `Content-Range`;
- content types `audio/webm` and `audio/mpeg`;
- long caching (`Cache-Control`);
- sizes and SHA-256 equal to the manifest;
- Web Audio playback, and the MP3 fallback;
- a blocked or missing file leaves the countdown silent, with the visuals unaffected.

The review builds were already checked against those exact URLs. A local route (`scripts/countdownAudioRoute.cjs`) answered them cross-origin, in the way Cloudinary does: CORS, ranges, content types and a 30-day cache. The browser regression and recordings ran through it.

**Bandwidth.** Visitors who never tap *Play music* download no audio at all.

| Who | Opus | MP3 |
|---|---|---|
| A visitor with sound on, from the final minute through the celebration | 4.85 MB | 6.66 MB |
| An hour of continuous playlist listening | about 53 MB | about 70 MB |

- **The account's headroom:** on 28 November the account had used 4.0 of its 25 monthly credits (2.6 GB of bandwidth). One credit is 1 GB of bandwidth.
- **What that allows:** if December's other use is similar, about 20 GB is free for audio. That is roughly 4,000 midnight visits with sound on, or about 380 hours of playlist listening, or a mix of the two.
- **If the credits run out:** Cloudinary may stop serving files until the next cycle. The countdown then plays silently, and its visuals are unaffected.

**The music off switch.** `COUNTDOWN_MUSIC=off`, set on the server, does two things:

- it removes the countdown's music and sounds for new answers of the clock;
- open pages stop the player at their next clock check, within 30 minutes.

Leaving it unset, or setting any other value, keeps the music on. It is documented in `.env.example`. Setting it is a production change, so it is the founder's to make. **Recommended:** check Cloudinary usage on 31 December, and use the switch if the credits run low.

## 15. Approval and release

- Founder creative approval: music, layouts, player, wording and Dial **approved on 29 November**. The rebuilt fireworks and extended celebration: **pending.**
- **Round 2, before approval (done):**
  - Type check and build are clean.
  - All 3,838 tests in the suite ran: 3,776 passed, 62 skipped, none failed. The countdown suites have 61 tests.
  - The browser regression had 49 checks, including axe WCAG 2.1 AA, with the late-arrival and wide-screen sharing checks added. On the first run, 44 passed. The 5 that failed found the layout fault and the replayed midnight moment (section 13). Both were fixed, and those 5 checks and the midnight, reduced-motion and sound checks were run again: all passed.
- **Round 1, before approval (done):** type check and build are clean. All 3,834 tests in the suite ran, with 3,771 passing and 62 skipped. The one failure was a stale 3.7.3 pin on the old seconds-light layer; it was updated for the new arm, and the countdown suites (81 tests) pass. The browser regression passed 45/45, including axe WCAG 2.1 AA on seven views.
- **After approval:** the Cloudinary upload and its checks (section 14), independent review, full regression, PR, CI, merge, deployment and live verification.

## 16. Remaining limitations

- **The quality of the music and the fireworks is unverified by ear.** I cannot hear it, and the founder's audition decides.
- **The fireworks are synthesised, not recorded** (section 1A).
- **Cloudinary delivery is not yet verified live.** It was checked against an emulation of the same URLs; the live checks follow the upload.
- **No physical device or TV testing.** Safari and Firefox were not run; Chromium only.
- **iPhone:** the MP3 fallback and Web Audio routing follow documented Safari behaviour, but have not been tested on a device.
- **Rights:** reasoned carefully, but not reviewed by a lawyer (section 3).

## 17. Greetings and Gifts: remaining frontend dependencies

**Nothing in this release activates either.** Mystery Greetings is not activated, and Mystery Gifts is not activated. No gate, secret, schema, payment setting or campaign was touched.

The Greetings countdown card's wording was updated (section 9). Its behaviour is unchanged.

**What I checked in the code (branch from main `3bee064`):**

- **Greetings:** the trusted-visitor resolver exists (`server/services/greetingsVisitor.ts`, configured by `EXPERIENCES_TRUSTED_PROXY_CIDRS`). Creation is offered only when the creation gate, the abuse secret and that trusted ingress are all configured (`greetingCreationOffered` in `server/services/experienceService.ts`). The frontend for creating, sharing and opening a greeting is complete. **No frontend work is outstanding.**
- **Gifts:** the status mapping (`shared/mysteryGifts.ts`) and the gift artwork are in the repository, dormant. None of the backend exists: no reservation or attach endpoint, no `greeting_gifts` table, no public gift read and no gate. The frontend integration (`docs/mystery-gifts-3-7-2.md` section 7) cannot start until it does.

**Checklist, in order. Each step needs its own approval:**

1. Founder: free Greetings preconditions (`docs/mystery-greetings-launch-3-6-1.md` section J.0): trusted ingress evidence, a verified backup, capacity and clean-up ownership.
2. Founder: install the optional schema, configure the abuse secret, then links, a controlled test greeting, and creation (J.1 to J.5).
3. Real-device acceptance of Greetings (J.6).
4. 3.5 (backend): Paystack merchant-scope confirmation for Data bought from Greetings, recorded and approved by the founder (Gifts section 6.1).
5. 3.5 (backend): the reservation and attach endpoints, the `greeting_gifts` table, the public read and the gate, recipient-safe notifications and Admin labelling, with the tests in 6.8 (sections 6.2 to 6.8).
6. Founder: approve one controlled real purchase (6.9).
7. Claude: the Gifts integration release behind its gate (section 7), then the founder's activation decision.

Website Builder and 3.8 work are outside this release and untouched.
