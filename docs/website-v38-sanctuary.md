# Mystery Hub 3.8 — Sanctuary, the flagship church website

**Design:** Sanctuary (`tmpl-grace-ministry`, layout `church`), Free plan.
**Starting checkpoint:** `origin/main` at `12245bd`. Full suite there: 3,864 tests, 3,800 pass, 0 fail, 64 skipped.
**Boundaries kept:** the Website Builder stays publicly suspended under DATA_ONLY; the Paystack initialization pause,
assisted checkout, campaign prices, supplier controls and route restrictions are untouched. No production setting,
feature flag or Cloudinary asset was changed or uploaded. Merging this work does not activate anything.

## 1. What a church website needed (research summary)

Ghanaian church sites (ICGC Holy Ghost Temple, Central Gospel, Christ Evangelical Mission, The Apostolic Church
Rehoboth and others) and the church templates of mainstream website builders converge on the same visitor
questions, in this order: **when are services, where is the church, how do I get there or ask, what is it like, can I
watch online.** Ghanaian sites add patterns the generic builders miss: several services on one Sunday (English, Twi,
Celebration), midweek and all-night prayer meetings, programme flyers shared as images (usually portrait, with text that
must not be cropped), WhatsApp as the first contact, and directions given by landmark ("near Coastal Junction").

The previous Sanctuary design answered almost none of these. Its gallery card and demo also claimed things the
Builder cannot do: online giving and MoMo tithes, a live broadcast banner, and confidential prayer requests.

## 2. What changed

### Visitor page (`SanctuaryTemplateView`)
- **Times first.** Up to four service times sit directly under the welcome photo (two per row on phones) and link to
  the full list.
- **Service times** grouped by day, Sunday first, then by the time written. Several services per day, midweek,
  monthly and overnight meetings all read naturally ("Last Friday of the month · 10 pm – 4 am").
- **Ministries & groups** as cards, with their meeting time when the owner gives one.
- **Watch online:** link cards only, from links the owner already saves. Nothing is embedded or auto-loaded; external
  links open in a new tab with `noopener noreferrer`.
- **Programmes & photos:** up to six photos or flyers, shown at their full shape (no cropping) with a native viewer.
- **Plan your visit:** "What to expect" notes, the address with Get directions, WhatsApp (tracked as
  `whatsapp_click`), Call and email, and optional church office hours.
- **Three styles:** Welcome (photo across the top, times overlapping it), Gathering (bold type beside a framed photo,
  for contemporary churches) and Heritage (centred serif, arched photo, for established denominations). All take the
  owner's colours; section order and visibility use the existing Layout control.
- **Honesty rules:** the gallery demo is labelled as an example. An owner's page never shows the sample name, address,
  welcome, flyers or links to fill an empty field; empty sections are hidden. No giving, tithes, MoMo, prayer-request,
  live-now or attendance claims anywhere.

### Owner editing
- Tapping a service opens **Day or group** and **Time** instead of price, group and badge. A line under the fields says
  where visitors will see it ("under Service times, on Sunday" or "under Ministries & groups").
- **Design → Style** offers the three church styles with drawings in the church's colours.
- **All Settings → Plan your visit** edits What to expect (up to ten notes, with plain ideas that invent no times)
  and church office hours. Shop policies are not shown for a church.
- Tapping a region edited in one place (the times strip, photos, Watch online, Plan your visit) names that place and
  opens it, instead of the generic "Change this in All Settings" note. The frame accepts only a closed list of areas.
- Example gatherings in a new website ask the owner to set a real day and time before keeping them.

### Business Workspace
- A church website's Overview shows **Keep your church page current**: service times and ministries, flyers and
  photos, watch links and Plan your visit, each with a count from saved content. Each opens the editor on that area,
  so every change goes through the same draft, review and publish steps. A shortcut never opens straight into publish.

## 3. Contracts used (no new stored fields)

| Church need | Existing field | Notes |
|---|---|---|
| Service or ministry | `items[]` | already validated and published |
| Day or group | `item.category` | a weekday (or "Monthly", "Weekdays") makes it a service; anything else a ministry |
| Time | `item.tag` | the owner's own words, shown exactly as typed, compared only to order a day |
| What to expect | `features[]` | existing limits: 10 notes × 80 characters |
| Flyers and photos | `gallery[]` | existing limit: 6 |
| Watch links | `ctaTarget` + `social` | only https links on YouTube, Facebook, TikTok, Instagram, Mixlr, Spotify or Apple Podcasts |
| Office hours | `hours` | shown as "Church office", never as service times |
| Theme scripture | copy slots `church.verse`, `church.verseRef` | optional; validated by the shared copy registry |
| Style | `styleVariant` | `welcome`, `gathering`, `heritage` added to the shared registry the server validates |
| Section order | `sections` | church registry added; Header, Hero, Service times, Plan your visit and Footer are essential |

The retired `church.itemButton` copy slot stays valid so older saved drafts still save; it is no longer offered.

**Decision for the founder (asked at Stage B):** times are free text in `tag` until a structured schedule exists.
This needs no migration later: a future `schedule` field can be filled from these values with the owner's review.

## 4. Codex handoff (3.5): church data the backend does not have yet

None of these are needed for this release. They are what would make Sanctuary complete. Each needs validation in
`server/services/websiteValidation.ts`, the publication allowlist in `server/services/websitePublication.ts`, draft
recovery and publish-change labels, and tests.

1. **Structured service times** on items: `schedule: {day: 0-6 | 'monthly' | 'weekdays', start: 'HH:MM', end?: 'HH:MM', overnight?: boolean, language?: string}`. Lets the page show "Next service" and an "Open now"-style badge in Ghana time. Keep `tag` as the display label.
2. **Dated programmes and events:** `events[]: {id, title, startsAt (Africa/Accra), endsAt?, venue?, flyer?, desc?}`, max ~12, past events hidden after their end. Distinct from weekly services. No ticketing or payment.
3. **Leaders:** `leaders[]: {id, name, role, photo?, bio?}`, max ~8. Owner-entered only; the demo must never invent a pastor.
4. **Ministries as their own list** (optional): if items stay shared, add `item.kind: 'service' | 'ministry'` so the owner's choice replaces the day-name rule.
5. **Sermons and media:** `media[]: {id, title, url, date?, speaker?}` with the same https host allowlist as `churchMediaPlatform`, plus `social.youtube` (today YouTube only comes through the main button).
6. **Media reference protection:** any new image field (`event.flyer`, `leader.photo`) must join the existing owner-media checks so a referenced upload is not deleted.
7. **Not to build:** online giving, MoMo tithes, donation accounts, prayer-request storage or any payment workflow. These stay out of scope until separately authorized with their own safeguards.

## 5. Photography proposal (needs separate authorization)

The current imagery is neutral Unsplash photography already used by the gallery (church interior `1519491050282`,
worship `1477281765962`, Bible study `1529070538774`, `1445445290350`, `1478147427282`). None shows a Ghanaian church.
Proposed set for Cloudinary `da6oeat7m` under `website/sanctuary/` (nothing uploaded):

| Public ID | Subject | Size | Licence source |
|---|---|---|---|
| `website/sanctuary/hero-interior` | Ghanaian church interior, morning light | 2400×1600 | commissioned or Unsplash/Pexels licence |
| `website/sanctuary/hero-worship` | Congregation in worship (no identifiable minors) | 2400×1600 | same |
| `website/sanctuary/flyer-sample` | Original example programme flyer (portrait) | 1080×1350 | made in-house |
| `website/sanctuary/ministry-youth` | Youth fellowship | 1600×1200 | same |
| `website/sanctuary/ministry-choir` | Choir | 1600×1200 | same |

Delivery: `f_auto,q_auto`, widths 480–1920 through the existing `getCloudinarySrcSet`. Each image needs a model
release where people are identifiable.

## 6. Verification (local, 2026-12-03)

| Gate | Result |
|---|---|
| Full suite (`npm test`) | 3,878 tests: 3,814 pass, 0 fail, 64 skipped (baseline 3,864 / 3,800 / 0 / 64; +14 new) |
| New focused tests | `server/suppliers/__tests__/sanctuary38.test.ts`, 14 tests |
| Updated tests | `builderV6`, `businessWorkspaceV721` (new `section` launch option in the same source checks), `websiteVisualEditor` (stub for the new editor module, area hints in the frame filter, `data-visual-area` treated like the other editor-only attributes) |
| Typecheck, build, `git diff --check` | pass |
| Browser review (`scripts/reviewSanctuary.cjs`, Chromium emulation) | 89/89 at 320, 390 and 1440; 148/148 at 360, 430, 768, 1024 and 1280; no horizontal overflow at any width |
| DATA_ONLY (local server, `PLATFORM_OPERATING_MODE=DATA_ONLY`) | `/website-builder`, the gallery preview of Sanctuary, `/my-business`, the editor, `/sites/…` and `POST /api/websites` all return 503 / `SERVICE_SUSPENDED`; the homepage has no Builder link or church wording |
| Bundles (vs `12245bd`) | entry `index` and `App` unchanged; shared template renderer chunk +7.7 kB gzip (the new design); editor +2.3 kB; Business Workspace +0.2 kB |
| Independent review | 4 medium findings fixed (older-browser CSS, no implied livestream from a social account, correct channel guidance, scripture field no longer pre-filled with the demo verse) and the minor ones (spacing, one-time shortcut area, notes saved as typed, viewer alt text and focus, list wording) |

Not done: physical-device testing (all phone checks were browser emulation) and an automated axe audit.
Known limits: times are free text until the Codex schedule field exists; adding church office hours starts from the
shared Mon–Sat default, which the owner sees and edits before publishing; the old, now unused `sanctuary` preset in
`PersonalityTemplateView` is left for a cleanup PR to keep this change focused.

Local review harness: `node scripts/reviewSanctuary.cjs [outDir]` against a development server (default
`http://localhost:3111`), synthetic churches only.
