import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Clock, Mail, MapPin, MessageCircle, Navigation, Phone, PlayCircle, Radio, X } from 'lucide-react';
import type { TemplateItem, WebsiteTemplate } from '../../../types';
import { SafeImage } from '../SafeImage.js';
import { ExampleTag } from '../ExampleTag';
import { websiteContactTarget, websiteSocialUrl } from '../SiteContactDetails';
import { useIsVisualEditing, useTemplateCopy, useVisualEditMarkers } from '../editor/VisualEditMarkers';
import { readableWebsiteColor, resolveStoreTheme, websiteActionText, mixWebsiteColor } from '../../../utils/websiteBrand';
import { getCloudinarySrcSet } from '../../../utils/cloudinary';
import { focalPosition, resolveWebsiteSections, websiteDirectionsUrl, websiteHoursRows } from '../../../config/websiteContentV5';
import { resolveWebsiteStyle } from '../../../config/websiteStyleVariants';
import { churchMinistries, churchServiceHighlights, churchServices, churchWatchLinks, type ChurchWatchLink } from '../../../config/sanctuary';
import { whatsappDigits } from '../../../utils/websiteOrderList';
import { storeMonogram } from './PersonalityTemplateView';

/**
 * Sanctuary (V3.8): a church website, not a business page with church words. Visitors learn when to come within the
 * first screen, then who the church is, its services and ministries, where to watch, photos and programme flyers, and
 * how to plan a first visit. Every visible fact is the owner's own content; the gallery demo is labelled as an example.
 * Three styles (Welcome, Gathering, Heritage) share one structure and the owner's palette.
 */

/** Gallery demo only. Owners write their own; an empty list hides the block. */
const DEMO_EXPECT = ['Services last about two hours, with worship, prayer and a message from the Bible.', 'Come as you are. You will see everything from suits and kaba to jeans.', 'Children’s church runs during the second service for ages 3 to 12.', 'Ushers at the main entrance will help you find a seat and answer questions.'];
const DEMO_GALLERY = [
  'https://images.unsplash.com/photo-1529070538774-1843cb3265df?auto=format&fit=crop&w=900&q=75',
  'https://images.unsplash.com/photo-1445445290350-18a3b86e0b5a?auto=format&fit=crop&w=900&q=75',
  'https://images.unsplash.com/photo-1478147427282-58a87a120781?auto=format&fit=crop&w=900&q=75',
];
const DEMO_WATCH: ChurchWatchLink[] = [{ platform: 'youtube', label: 'YouTube', url: '#watch' }, { platform: 'facebook', label: 'Facebook', url: '#watch' }];

const CSS = `
.sc{min-height:100%;-webkit-font-smoothing:antialiased;font-family:'Plus Jakarta Sans',system-ui,sans-serif;-webkit-tap-highlight-color:transparent}
.sc *{box-sizing:border-box}
/* Owner prompts and empty sections: hidden for visitors, shown on the editing canvas (plain selectors for old browsers). */
.sc [data-editor-only]{display:none!important}
.visual-selection-surface .sc [data-editor-only]{display:block!important}
.visual-selection-surface .sc .sc-times[data-editor-only]{display:grid!important}
.visual-selection-surface .sc .sc-place[data-editor-only]{display:flex!important}
.sc-wrap{width:100%;max-width:1160px;margin:0 auto;padding:0 20px}
@media(min-width:768px){.sc-wrap{padding:0 40px}}
.sc a{color:inherit}
.sc-head{position:sticky;top:0;z-index:30;border-bottom:1px solid var(--sc-line);backdrop-filter:saturate(1.4) blur(10px);-webkit-backdrop-filter:saturate(1.4) blur(10px)}
.sc-head-in{display:flex;align-items:center;gap:14px;min-height:64px}
.sc-brand{display:flex;align-items:center;gap:10px;min-width:0;flex:1;text-decoration:none}
.sc-mark{width:40px;height:40px;flex:none;border-radius:50%;display:grid;place-items:center;overflow:hidden;font-weight:700;font-size:14px;letter-spacing:.02em}
.sc-name{font-size:17px;line-height:1.15;font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.sc-links{display:none;gap:4px}
.sc-links a{display:inline-flex;align-items:center;min-height:44px;padding:0 10px;border-radius:999px;font-size:14px;font-weight:600;text-decoration:none;opacity:.86}
.sc-links a:hover{opacity:1}
@media(min-width:1024px){.sc-links{display:flex}}
.sc-subnav{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;margin:0 -8px;padding:0 8px 6px}
.sc-subnav::-webkit-scrollbar{display:none}
.sc-subnav a{flex:none;display:inline-flex;align-items:center;min-height:44px;padding:0 12px;border-radius:999px;font-size:14px;font-weight:600;text-decoration:none;border:1px solid var(--sc-line)}
@media(min-width:1024px){.sc-subnav{display:none}}
.sc-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:0 22px;border-radius:999px;font-weight:700;font-size:15px;text-decoration:none;white-space:nowrap;border:1.5px solid transparent;cursor:pointer;transition:filter .15s ease,transform .15s ease}
.sc-btn:hover{filter:brightness(1.06)}.sc-btn:active{transform:scale(.98)}
.sc-btn-sm{min-height:44px;padding:0 16px;font-size:14px}
.sc-head .sc-btn{flex:none}
@media(max-width:380px){.sc-head .sc-btn{padding:0 12px;font-size:13px}}
.sc-eyebrow{display:inline-block;font-size:12px;font-weight:700;letter-spacing:.16em;text-transform:uppercase}
.sc-h1{font-size:clamp(2.3rem,8.6vw,4.4rem);line-height:1.03;font-weight:600;margin:14px 0 0;text-wrap:balance;overflow-wrap:anywhere}
.sc-lede{font-size:17px;line-height:1.6;margin:16px 0 0;max-width:38rem}
.sc-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}
.sc-sec{padding:64px 0}
@media(min-width:768px){.sc-sec{padding:96px 0}}
.sc-h2{font-size:clamp(1.8rem,5.4vw,2.8rem);line-height:1.08;font-weight:600;margin:10px 0 0;text-wrap:balance;overflow-wrap:anywhere}
.sc-intro{font-size:16px;line-height:1.65;margin:14px 0 0;max-width:40rem}
.sc-art{position:relative;overflow:hidden;background:var(--sc-surface)}
.sc-art img{width:100%;height:100%;object-fit:cover;display:block}

/* Times strip: the first thing a visitor looks for. */
.sc-times{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1px;border:1px solid var(--sc-line);border-radius:20px;overflow:hidden;background:var(--sc-line)}
.sc-time{padding:16px 18px;min-width:0;text-decoration:none;display:block;background:var(--sc-surface)}
.sc-time:last-child:nth-child(odd){grid-column:1/-1}
@media(max-width:340px){.sc-time{padding:14px 12px}.sc-time-at{font-size:19px!important}}
@media(min-width:640px){.sc-times{grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}.sc-time:last-child:nth-child(odd){grid-column:auto}}
.sc-time-day{font-size:12px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
.sc-time-at{display:block;font-size:22px;line-height:1.15;font-weight:700;margin-top:4px;font-variant-numeric:tabular-nums}
.sc-time-name{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:14px;line-height:1.4;margin-top:2px;overflow:hidden;overflow-wrap:anywhere}

/* Welcome style: photo across the top, the welcome over it, times overlapping its lower edge. */
.sc-welcome .sc-hero{position:relative;color:#fff;overflow:hidden;min-height:min(64vh,560px);display:flex;align-items:flex-end}
@media(min-width:768px){.sc-welcome .sc-hero{min-height:min(78vh,720px)}}
.sc-welcome .sc-hero .sc-art{position:absolute;inset:0}
.sc-welcome .sc-scrim{position:absolute;inset:0;background:linear-gradient(180deg,rgba(8,8,12,.38) 0%,rgba(8,8,12,.2) 35%,rgba(8,8,12,.78) 100%)}
.sc-welcome .sc-hero-in{position:relative;padding-top:96px;padding-bottom:100px}
@media(min-width:900px){.sc-welcome .sc-hero-in{padding-top:160px;padding-bottom:140px}}
.sc-welcome .sc-lede{color:rgba(255,255,255,.9)}
.sc-welcome .sc-times-dock{position:relative;margin-top:-64px;z-index:2}

/* Gathering style: bold type beside a framed photo, the week listed right under the promise. */
.sc-gathering :is(h1,h2,h3,h4,.site-display):not(.sc-eyebrow){font-family:'Plus Jakarta Sans',system-ui,sans-serif!important;letter-spacing:-.03em}
.sc-gathering .sc-h1{font-weight:800;font-size:clamp(2.6rem,10vw,5.4rem);line-height:.98}
.sc-gathering .sc-h2{font-weight:800}
.sc-gathering .sc-hero{padding:40px 0 56px}
.sc-gathering .sc-hero-grid{display:grid;gap:32px}
@media(min-width:960px){.sc-gathering .sc-hero-grid{grid-template-columns:1.05fr .95fr;align-items:center;gap:64px}.sc-gathering .sc-hero{padding:72px 0 88px}}
.sc-gathering .sc-hero .sc-art{border-radius:28px;aspect-ratio:4/5;max-height:640px}
@media(max-width:959px){.sc-gathering .sc-hero .sc-art{aspect-ratio:4/3}}
.sc-gathering .sc-times{border-radius:16px}
.sc-gathering .sc-btn{border-radius:14px}

/* Heritage style: centred serif, an arched photo, generous calm spacing. */
.sc-heritage .sc-hero{padding:48px 0 24px;text-align:center}
.sc-heritage .sc-hero .sc-lede{margin-left:auto;margin-right:auto}
.sc-heritage .sc-hero .sc-actions{justify-content:center}
.sc-heritage .sc-h1{font-weight:500;font-size:clamp(2.3rem,8vw,4.2rem)}
.sc-heritage .sc-arch{margin:40px auto 0;max-width:760px;aspect-ratio:4/3;border-radius:999px 999px 28px 28px}
@media(min-width:768px){.sc-heritage .sc-arch{aspect-ratio:16/10;border-radius:400px 400px 28px 28px}}
.sc-heritage .sc-rule{width:64px;height:1px;margin:0 auto 18px;background:currentColor;opacity:.5}
.sc-heritage .sc-times{border-radius:4px}
.sc-heritage .sc-sec-head{text-align:center}.sc-heritage .sc-sec-head .sc-intro{margin-left:auto;margin-right:auto}
/* Headings beside a column of text stay with that column; only full-width headings centre. */
@media(min-width:900px){.sc-heritage :is(.sc-about,.sc-visit) .sc-sec-head{text-align:left}.sc-heritage :is(.sc-about,.sc-visit) .sc-sec-head .sc-intro{margin-left:0}}
.sc-heritage .sc-min{grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),340px));justify-content:center}

/* About. */
.sc-about{display:grid;gap:28px}
@media(min-width:900px){.sc-about{grid-template-columns:1fr 1fr;gap:72px;align-items:start}}
.sc-body p{font-size:17px;line-height:1.75;margin:0 0 16px;white-space:pre-line}
.sc-verse{margin:0;padding:26px 0 0;border-top:1px solid var(--sc-line)}
.sc-verse p{font-size:clamp(1.3rem,3.6vw,1.75rem);line-height:1.35;margin:0;font-style:italic;text-wrap:balance}
.sc-verse cite{display:block;margin-top:12px;font-size:13px;font-style:normal;font-weight:700;letter-spacing:.12em;text-transform:uppercase}

/* Services: grouped by day like a printed order of service. */
.sc-days{margin-top:36px;display:grid;gap:36px}
@media(min-width:900px){.sc-days{grid-template-columns:1fr 1fr;gap:40px 64px}}
.sc-day h3{font-size:22px;font-weight:600;margin:0 0 6px;padding-bottom:12px;border-bottom:2px solid currentColor}
.sc-row{position:relative;display:grid;grid-template-columns:96px 1fr;gap:4px 16px;padding:18px 0;border-bottom:1px solid var(--sc-line)}
.sc-row.has-photo{grid-template-columns:96px 1fr 84px}
.sc-row-at{font-size:16px;font-weight:700;line-height:1.35;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.sc-row h4{font-size:17px;line-height:1.35;font-weight:700;margin:0;overflow-wrap:anywhere}
.sc-row p{font-size:15px;line-height:1.55;margin:4px 0 0}
.sc-row-img{width:84px;height:84px;border-radius:14px;object-fit:cover}
@media(max-width:420px){.sc-row{grid-template-columns:76px 1fr}.sc-row.has-photo{grid-template-columns:76px 1fr 64px}.sc-row-img{width:64px;height:64px}}

/* Ministries. */
.sc-min{display:grid;gap:16px;margin-top:32px;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr))}
.sc-min-when{display:flex;gap:6px;align-items:center;font-size:14px;font-weight:600;margin:6px 0 0}
.sc-min-card{position:relative;border:1px solid var(--sc-line);border-radius:22px;overflow:hidden;background:var(--sc-surface);display:flex;flex-direction:column}
.sc-min-card .sc-art{aspect-ratio:4/3}
.sc-min-body{padding:20px 20px 22px}
.sc-min-body h3{font-size:20px;font-weight:600;margin:6px 0 0;overflow-wrap:anywhere}
.sc-min-body p{font-size:15px;line-height:1.55;margin:8px 0 0}

/* Online channels: links, never an embed, so nothing heavy loads until a visitor chooses. */
.sc-watch{border-radius:28px;padding:32px 24px;display:grid;gap:24px}
@media(min-width:900px){.sc-watch{grid-template-columns:1.1fr .9fr;align-items:center;padding:56px}}
.sc-watch-links{display:grid;gap:10px}
.sc-watch-link{display:flex;align-items:center;gap:14px;min-height:64px;padding:12px 18px;border-radius:18px;text-decoration:none;font-weight:700;font-size:16px}
.sc-watch-link small{display:block;font-weight:500;font-size:13px;opacity:.8}
.sc-watch-link .sc-go{margin-left:auto;flex:none}

/* Programmes and photos: flyers keep their shape (no cropping); tap to see the whole flyer. */
.sc-photos{columns:2 160px;column-gap:12px;margin-top:32px}
@media(min-width:900px){.sc-photos{columns:3 220px;column-gap:16px}}
.sc-photo{display:block;width:100%;margin:0 0 12px;break-inside:avoid;border-radius:16px;overflow:hidden;border:0;padding:0;cursor:zoom-in;background:var(--sc-surface)}
.sc-photo img{display:block;width:100%;height:auto}
.sc-viewer{border:0;padding:0;background:transparent;max-width:min(96vw,980px);max-height:94vh;width:100%}
.sc-viewer::backdrop{background:rgba(6,6,10,.88)}
.sc-viewer img{display:block;max-width:100%;max-height:86vh;margin:0 auto;object-fit:contain;border-radius:12px}
.sc-viewer-close{position:fixed;top:14px;right:14px;width:48px;height:48px;border-radius:999px;border:0;background:#fff;color:#111;display:grid;place-items:center;cursor:pointer}

/* Visit. */
.sc-visit{display:grid;gap:28px}
@media(min-width:900px){.sc-visit{grid-template-columns:1.1fr .9fr;gap:56px;align-items:start}}
.sc-expect{list-style:none;margin:24px 0 0;padding:0;display:grid;gap:14px}
.sc-expect li{display:grid;grid-template-columns:28px 1fr;gap:10px;font-size:16px;line-height:1.55}
.sc-expect li::before{content:"";width:10px;height:10px;border-radius:50%;margin-top:8px;background:var(--sc-accent)}
.sc-card{border:1px solid var(--sc-line);border-radius:26px;padding:26px;background:var(--sc-surface)}
.sc-card h3{font-size:14px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;margin:0}
.sc-place{display:flex;gap:10px;font-size:17px;line-height:1.5;margin:10px 0 0;overflow-wrap:anywhere}
.sc-card-actions{display:grid;gap:10px;margin-top:20px}
.sc-card-actions .sc-btn{width:100%}
.sc-hours{margin:10px 0 0;display:grid;grid-template-columns:auto 1fr;gap:6px 18px;font-size:15px}
.sc-hours dt{font-weight:600}.sc-hours dd{margin:0}
.sc-divider{height:1px;background:var(--sc-line);margin:22px 0}
.sc-foot{padding:44px 0 52px}
.sc-foot-in{display:grid;gap:18px}
@media(min-width:900px){.sc-foot-in{grid-template-columns:1.2fr 1fr;align-items:end}}
.sc-foot small{font-size:13px;opacity:.75}
.sc-empty{border:1.5px dashed var(--sc-line);border-radius:18px;padding:22px;margin-top:24px;font-size:15px;line-height:1.5}
[id]{scroll-margin-top:84px}
@media(prefers-reduced-motion:reduce){.sc-btn{transition:none}}
`;

/** Media links the owner chose to share say what they open; social accounts are followed, never presented as a live service. */
const WATCH_VERB: Record<string, string> = { youtube: 'Watch on', mixlr: 'Listen on', audio: 'Listen on' };
const ICON: Record<string, React.ComponentType<{ size?: number; 'aria-hidden'?: boolean }>> = { youtube: PlayCircle, facebook: Radio, tiktok: PlayCircle, instagram: PlayCircle, mixlr: Radio, audio: Radio, link: ArrowUpRight };

export function SanctuaryTemplateView({ template }: { template: WebsiteTemplate; onCtaClick?: () => void }) {
  const edit = useVisualEditMarkers();
  const editing = useIsVisualEditing();
  const copy = useTemplateCopy(template);
  const content = template.siteContent;
  const owner = !!content;
  const style = resolveWebsiteStyle('church', content?.styleVariant, owner) || 'welcome';
  const [viewer, setViewer] = useState<{ src: string; alt: string; opener: HTMLElement } | null>(null);

  const theme = resolveStoreTheme(template.colorScheme || {});
  const dark = theme.text.toLowerCase() === '#f8fafc';
  const muted = readableWebsiteColor(dark ? '#b9bfcc' : '#5b6170', [theme.background, theme.surface]);
  const accent = theme.accent, onAccent = websiteActionText(accent), accentText = theme.accentText;
  const deep = template.colorScheme?.primary || theme.text;
  const band = dark ? mixWebsiteColor(theme.background, '#ffffff', 0.05) : mixWebsiteColor(theme.background, deep, 0.06);
  const line = theme.hairline;

  const name = template.demoBusinessName;
  // An owner's page shows only what the owner saved: the gallery's sample welcome, address and story never fill a gap.
  const tagline = owner ? content?.tagline?.trim() || `Welcome to ${name}` : template.demoHeroTagline;
  const location = owner ? (content?.location || '').trim() : template.location || '';
  const about = owner ? (content?.aboutText || '').trim() : template.demoSubtext;
  const items = template.items || [];
  const services = churchServices(items);
  const ministries = churchMinistries(items);
  const highlights = churchServiceHighlights(items);
  const watch = owner ? churchWatchLinks(content, websiteSocialUrl) : DEMO_WATCH;
  const gallery = owner ? content?.gallery || [] : DEMO_GALLERY;
  const expect = owner ? (content?.features || []).filter(f => f && f.trim()) : DEMO_EXPECT;
  const whatsapp = owner ? whatsappDigits(content?.whatsapp) : '';
  const phone = owner ? (content?.phone || '').replace(/[^\d+]/g, '') : '';
  const email = owner ? content?.email || '' : '';
  const directions = websiteDirectionsUrl(location);
  const officeHours = owner ? websiteHoursRows(content?.hours) : [];
  const verse = copy.optional('verse'), verseRef = copy.optional('verseRef');
  const heroMeta = content?.imageMeta?.heroImage;
  const hero = template.heroImage;
  const heroSrcSet = hero ? getCloudinarySrcSet(hero, [480, 768, 1024, 1440, 1920], { format: 'auto', quality: 'auto' }) : undefined;
  const area = (id: string) => editing ? { 'data-visual-area': id } : {};
  // Canvas first: the editor shows exactly the visitor's markup. Parts with nothing saved yet carry `data-editor-only`
  // and are hidden everywhere except the editing canvas, where they give the owner something to tap.
  const editorOnly = (empty: boolean) => empty ? { 'data-editor-only': '' } : {};
  const filled: Record<string, boolean> = { welcome: true, services: services.length > 0 || !owner, ministries: ministries.length > 0, watch: watch.length > 0, gallery: gallery.length > 0, visit: true };
  const solid = { backgroundColor: accent, color: onAccent };

  // The second hero button is the owner's main button: their own link (a livestream, say) or their WhatsApp/phone.
  const secondaryHref = owner ? websiteContactTarget(content) : '#watch';
  const secondaryExternal = /^https?:/.test(secondaryHref);
  const secondary = <a href={secondaryHref} target={secondaryExternal ? '_blank' : undefined} rel={secondaryExternal ? 'noopener noreferrer' : undefined} className="sc-btn"
    data-website-event={secondaryHref.startsWith('https://wa.me/') ? 'whatsapp_click' : undefined}
    style={style === 'welcome' ? { borderColor: 'rgba(255,255,255,.7)', color: '#fff' } : { borderColor: line, color: theme.text }} {...edit('content:ctaLabel')}>{owner ? content?.ctaLabel || 'Contact us' : 'Find us online'}</a>;
  const primary = <a href="#visit" className="sc-btn" style={solid}><span {...copy.edit('primary')}>{copy.text('primary')}</span><ArrowRight size={18} aria-hidden="true" /></a>;

  const heroImage = (className: string, sizes: string) => hero ? <div className={`sc-art ${className}`} {...edit('content:heroImage')}>
    <SafeImage src={hero} srcSet={heroSrcSet} sizes={sizes} alt={heroMeta?.alt || ''} loading="eager" fetchPriority="high" className="w-full h-full" style={{ objectPosition: focalPosition(heroMeta) }} />
  </div> : null;

  const heroWords = (onPhoto: boolean) => <>
    <span className="sc-eyebrow" style={{ color: onPhoto ? '#fff' : accentText }} {...copy.edit('eyebrow')}>{copy.text('eyebrow')}</span>
    <h1 id="sc-title" className="sc-h1 site-display" style={{ color: onPhoto ? '#fff' : theme.text }} {...edit('content:tagline')}>{tagline}</h1>
    {location && <p className="sc-lede" style={{ color: onPhoto ? 'rgba(255,255,255,.9)' : muted, display: 'flex', gap: 8, alignItems: 'flex-start', justifyContent: style === 'heritage' ? 'center' : undefined }}><MapPin size={18} aria-hidden="true" style={{ flex: 'none', marginTop: 4 }} /><span>{location}</span></p>}
    <div className="sc-actions">{primary}{secondary}</div>
  </>;

  const times = highlights.length > 0 ? <div className="sc-times" {...area('items')} style={{ color: theme.surfaceText }} role="group" aria-label="Service times">
    {highlights.map((h, i) => <a key={`${h.id || i}`} href="#services" className="sc-time" {...(h.id ? edit(`item:${h.id}`) : {})}>
      <span className="sc-time-day" style={{ color: theme.surfaceAccentText }}>{h.day}</span>
      <span className="sc-time-at site-display">{h.time || 'See times'}</span>
      <span className="sc-time-name" style={{ color: theme.surfaceMutedText }}>{h.name}</span>
    </a>)}
  </div> : owner ? <div className="sc-times" {...area('items')} {...editorOnly(true)} style={{ color: theme.surfaceText }}><span className="sc-time"><span className="sc-time-day">Service times</span><span className="sc-time-at">Add your first service</span><span className="sc-time-name">Give it a day such as Sunday and a time.</span></span></div> : null;

  const sectionHead = (eyebrowSlot: string | null, headingSlot: string, introSlot?: string, id?: string) => <div className="sc-sec-head">
    {eyebrowSlot && <span className="sc-eyebrow" style={{ color: accentText }} {...copy.edit(eyebrowSlot)}>{copy.text(eyebrowSlot)}</span>}
    <h2 id={id} className="sc-h2 site-display" {...copy.edit(headingSlot)}>{copy.text(headingSlot)}</h2>
    {introSlot && <p className="sc-intro" style={{ color: muted }} {...copy.edit(introSlot)}>{copy.text(introSlot)}</p>}
  </div>;

  const row = (item: TemplateItem) => <div key={item.id || item.name} className={`sc-row${item.image ? ' has-photo' : ''}`} {...edit(`item:${item.id}`)}>
    <ExampleTag item={item} corner="right" />
    <span className="sc-row-at" style={{ color: accentText }}>{item.tag || ''}</span>
    <div style={{ minWidth: 0 }}><h4>{item.name}</h4>{item.desc && <p style={{ color: muted }}>{item.desc}</p>}</div>
    {item.image && <SafeImage src={item.image} alt={item.alt || ''} sizes="84px" className="sc-row-img" style={{ objectPosition: focalPosition(item.focal) }} />}
  </div>;

  const blocks: Record<string, React.ReactNode> = {
    welcome: <section key="welcome" id="about" className="sc-sec" aria-labelledby="sc-about">
      <div className="sc-wrap sc-about">
        <div>{sectionHead('welcomeEyebrow', 'welcomeHeading', undefined, 'sc-about')}</div>
        <div>
          <div className="sc-body" style={{ color: theme.text }} {...editorOnly(!about)}><p {...edit('content:aboutText')}>{about}</p></div>
          <blockquote className="sc-verse" {...editorOnly(!verse && !verseRef)}>
            <p className="site-display" {...copy.edit('verse')} style={{ color: theme.text }}>{verse}</p>
            <cite style={{ color: accentText }} {...copy.edit('verseRef')} {...editorOnly(!verseRef)}>{verseRef}</cite>
          </blockquote>
        </div>
      </div>
    </section>,
    services: <section key="services" id="services" className="sc-sec" {...editorOnly(!filled.services)} style={{ backgroundColor: band }} aria-labelledby="sc-services">
      <div className="sc-wrap">
        {sectionHead('itemsEyebrow', 'itemsHeading', 'itemsIntro', 'sc-services')}
        {services.length > 0 ? <div className="sc-days">{services.map(group => <div key={group.day} className="sc-day">
          <h3 className="site-display">{group.day}</h3>
          {group.items.map(row)}
        </div>)}</div> : <div className="sc-empty" {...area('items')} style={{ color: muted }}>Add a service and give it a day such as <strong>Sunday</strong> or <strong>Wednesday</strong>. It appears here and at the top of your page.</div>}
      </div>
    </section>,
    ministries: <section key="ministries" id="ministries" className="sc-sec" {...editorOnly(!filled.ministries)} aria-labelledby="sc-ministries">
      <div className="sc-wrap">
        {sectionHead(null, 'ministriesHeading', undefined, 'sc-ministries')}
        <div className="sc-min">{ministries.map(item => <article key={item.id || item.name} className="sc-min-card" {...edit(`item:${item.id}`)}>
          <ExampleTag item={item} corner={item.image ? 'left' : 'right'} flow={!item.image} />
          {item.image && <div className="sc-art"><SafeImage src={item.image} alt={item.alt || ''} sizes="(min-width: 900px) 33vw, 100vw" className="w-full h-full" style={{ objectPosition: focalPosition(item.focal) }} /></div>}
          <div className="sc-min-body" style={{ color: theme.surfaceText }}>
            {item.category && <span className="sc-eyebrow" style={{ color: theme.surfaceAccentText, fontSize: 11 }}>{item.category}</span>}
            <h3 className="site-display">{item.name}</h3>
            {item.tag?.trim() && <p className="sc-min-when" style={{ color: theme.surfaceText }}><Clock size={14} aria-hidden="true" />{item.tag}</p>}
            {item.desc && <p style={{ color: theme.surfaceMutedText }}>{item.desc}</p>}
          </div>
        </article>)}</div>
      </div>
    </section>,
    watch: <section key="watch" id="watch" className="sc-sec" {...editorOnly(!filled.watch)} style={{ paddingTop: 0 }} aria-labelledby="sc-watch">
      <div className="sc-wrap"><div className="sc-watch" style={{ backgroundColor: deep, color: websiteActionText(deep) }} {...area('watch')}>
        <div>
          <h2 id="sc-watch" className="sc-h2 site-display" style={{ marginTop: 0 }} {...copy.edit('watchHeading')}>{copy.text('watchHeading')}</h2>
          <p className="sc-intro" style={{ opacity: .85 }} {...copy.edit('watchIntro')}>{copy.text('watchIntro')}</p>
          {!owner && <p className="sc-intro" style={{ opacity: .7, fontSize: 13 }}>Example links. Each church adds its own channels.</p>}
        </div>
        <div className="sc-watch-links">
          {watch.length ? watch.map(link => { const Icon = ICON[link.platform] || ArrowUpRight; return <a key={link.platform + link.url} href={link.url} target={owner ? '_blank' : undefined} rel={owner ? 'noopener noreferrer' : undefined} className="sc-watch-link" style={{ backgroundColor: mixWebsiteColor(deep, '#ffffff', 0.1) }} onClick={!owner ? e => e.preventDefault() : undefined}>
            <Icon size={26} aria-hidden={true} /><span>{WATCH_VERB[link.platform] || 'Follow on'} {link.label}<small>Opens {link.label}</small></span><ArrowUpRight className="sc-go" size={20} aria-hidden="true" />
          </a>; }) : <p className="sc-intro" style={{ opacity: .85 }}>Add your YouTube or Facebook link and it appears here.</p>}
        </div>
      </div></div>
    </section>,
    gallery: <section key="gallery" id="photos" className="sc-sec" {...editorOnly(!filled.gallery)} style={{ backgroundColor: band }} aria-labelledby="sc-photos-h">
      <div className="sc-wrap">
        {sectionHead(null, 'galleryHeading', undefined, 'sc-photos-h')}
        {!owner && <p className="sc-intro" style={{ color: muted, fontSize: 14 }}>Example photos. Churches add their own photos and programme flyers.</p>}
        {gallery.length ? <div className="sc-photos" {...area('media')}>{gallery.map((src, i) => <button key={src + i} type="button" className="sc-photo" onClick={event => { if (!editing) setViewer({ src, alt: `${name}, photo or programme ${i + 1}`, opener: event.currentTarget }); }} aria-label={`View photo ${i + 1} of ${gallery.length} full size`}>
          <SafeImage src={src} alt={`${name}, photo or programme ${i + 1}`} sizes="(min-width: 900px) 33vw, 50vw" />
        </button>)}</div> : <div className="sc-empty" {...area('media')} style={{ color: muted }}>Add up to six photos or programme flyers. Flyers keep their full shape, nothing is cropped.</div>}
      </div>
    </section>,
    visit: <section key="visit" id="visit" className="sc-sec" aria-labelledby="sc-visit">
      <div className="sc-wrap sc-visit">
        <div>
          {sectionHead(null, 'visitHeading', 'visitIntro', 'sc-visit')}
          <div {...area('visit')} {...editorOnly(!expect.length)}>
            <h3 className="sc-eyebrow" style={{ color: accentText, marginTop: 32 }} {...copy.edit('expectHeading')}>{copy.text('expectHeading')}</h3>
            {expect.length ? <ul className="sc-expect">{expect.map((line, i) => <li key={i}>{line}</li>)}</ul> : <p className="sc-empty" style={{ color: muted }}>Tell first-time visitors what a service is like: how long it lasts, where to park, what is on for children.</p>}
          </div>
        </div>
        <div className="sc-card" style={{ color: theme.surfaceText }}>
          <h3 style={{ color: theme.surfaceAccentText }}>Find us</h3>
          <p className="sc-place" {...edit('content:location')} {...editorOnly(!location)}><MapPin size={20} aria-hidden="true" style={{ flex: 'none', marginTop: 3 }} />{location}</p>
          <div className="sc-card-actions">
            {directions && <a className="sc-btn" href={directions} target="_blank" rel="noopener noreferrer" style={solid}><Navigation size={18} aria-hidden="true" />Get directions</a>}
            {whatsapp && <a className="sc-btn" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer" data-website-event="whatsapp_click" style={{ borderColor: line, color: theme.surfaceText }} {...edit('content:whatsapp')}><MessageCircle size={18} aria-hidden="true" />Message us on WhatsApp</a>}
            {phone && <a className="sc-btn" href={`tel:${phone}`} style={{ borderColor: line, color: theme.surfaceText }} {...edit('content:phone')}><Phone size={18} aria-hidden="true" />Call {content?.phone}</a>}
            {email && <a className="sc-btn sc-btn-sm" href={`mailto:${email}`} style={{ color: theme.surfaceText }} {...edit('content:email')}><Mail size={16} aria-hidden="true" />{email}</a>}
            {!owner && <p style={{ color: theme.surfaceMutedText, fontSize: 13, margin: 0 }}>Each church adds its own WhatsApp number, phone and email.</p>}
            {owner && !whatsapp && !phone && !email && <p {...editorOnly(true)} className="sc-place" style={{ color: theme.surfaceMutedText, fontSize: 14 }} {...edit('content:whatsapp')}>Add your WhatsApp number or phone so visitors can ask before they come.</p>}
          </div>
          {officeHours.length > 0 && <><div className="sc-divider" /><h3 style={{ color: theme.surfaceAccentText, display: 'flex', gap: 8, alignItems: 'center' }}><Clock size={16} aria-hidden="true" />Church office</h3>
            <dl className="sc-hours">{officeHours.map(r => <React.Fragment key={r.days}><dt>{r.days}</dt><dd style={{ color: theme.surfaceMutedText }}>{r.time}</dd></React.Fragment>)}</dl></>}
        </div>
      </div>
    </section>,
  };

  const sections = resolveWebsiteSections('church', content?.sections);
  const anchors: Record<string, string> = { welcome: '#about', services: '#services', ministries: '#ministries', watch: '#watch', gallery: '#photos', visit: '#visit' };
  const nav = sections.filter(s => s.visible && s.nav && anchors[s.id] && filled[s.id] && s.id !== 'visit');
  const navLinks = nav.map(s => <a key={s.id} href={anchors[s.id]}>{s.nav}</a>);
  const timesVisible = sections.find(s => s.id === 'services')?.visible !== false;

  return <div className={`sc sc-${style}`} style={{ backgroundColor: theme.background, color: theme.text, '--sc-line': line, '--sc-surface': theme.surface, '--sc-accent': accent } as React.CSSProperties}>
    <style>{CSS}</style>
    <header className="sc-head" style={{ backgroundColor: `${theme.background}ee` }}>
      <div className="sc-wrap">
        <div className="sc-head-in">
          <a href="#top" className="sc-brand" aria-label={`${name}, back to top`}>
            <span className="sc-mark site-display" style={content?.logoUrl ? { background: '#fff', border: `1px solid ${line}` } : { backgroundColor: deep, color: websiteActionText(deep) }}>
              {content?.logoUrl ? <SafeImage {...edit('content:logoUrl')} src={content.logoUrl} alt={content.imageMeta?.logoUrl?.alt || `${name} logo`} className="w-full h-full" style={{ objectFit: 'contain' }} />
                : <span {...edit('content:logoUrl')} aria-hidden="true">{storeMonogram(name)}</span>}
            </span>
            <span className="sc-name site-display" {...edit('content:businessName')}>{name}</span>
          </a>
          <nav className="sc-links" aria-label="Website sections">{navLinks}</nav>
          <a href="#visit" className="sc-btn sc-btn-sm" style={solid}>{copy.text('primary')}</a>
        </div>
        {nav.length > 0 && <nav className="sc-subnav" aria-label="Website sections (phone)">{navLinks}</nav>}
      </div>
    </header>

    <main id="top">
      {style === 'welcome' ? <>
        <section className="sc-hero" aria-labelledby="sc-title" style={{ backgroundColor: deep }}>
          {heroImage('', '100vw')}<div className="sc-scrim" aria-hidden="true" />
          <div className="sc-wrap sc-hero-in"><div style={{ maxWidth: 760 }}>{heroWords(true)}</div></div>
        </section>
        {timesVisible && times && <div className="sc-wrap sc-times-dock" {...editorOnly(!highlights.length)}>{times}</div>}
      </> : style === 'gathering' ? <section className="sc-hero" aria-labelledby="sc-title">
        <div className="sc-wrap sc-hero-grid">
          <div style={{ minWidth: 0 }}>{heroWords(false)}{timesVisible && times && <div style={{ marginTop: 32 }} {...editorOnly(!highlights.length)}>{times}</div>}</div>
          <div style={{ minWidth: 0 }}>{heroImage('', '(min-width: 960px) 45vw, 100vw')}</div>
        </div>
      </section> : <section className="sc-hero" aria-labelledby="sc-title">
        <div className="sc-wrap"><div className="sc-rule" aria-hidden="true" style={{ color: accentText }} />{heroWords(false)}</div>
        <div className="sc-wrap">{heroImage('sc-arch', '(min-width: 800px) 760px, 100vw')}</div>
        {timesVisible && times && <div className="sc-wrap" style={{ marginTop: 28 }} {...editorOnly(!highlights.length)}>{times}</div>}
      </section>}

      {sections.filter(s => !['header', 'hero', 'footer'].includes(s.id)).map(s => s.visible ? (blocks[s.id] || null) : null)}
    </main>

    <footer className="sc-foot" style={{ backgroundColor: deep, color: websiteActionText(deep) }}>
      <div className="sc-wrap sc-foot-in">
        <div>
          <p className="sc-h2 site-display" style={{ fontSize: 28, margin: 0 }}>{name}</p>
          {location && <p style={{ margin: '8px 0 0', opacity: .85 }}>{location}</p>}
          {/* The shared contact destination: the main button lands here when no WhatsApp, phone or email is saved. */}
          {!owner ? template.hoursOrContact && <p style={{ margin: '8px 0 0', opacity: .7 }}>{template.hoursOrContact}</p>
            : !whatsapp && !phone && !email && <p id="website-contact-details" style={{ margin: '8px 0 0', opacity: .8 }} {...edit('content:whatsapp')}>Contact details coming soon.</p>}
        </div>
        <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
          {(owner ? watch : []).map(l => <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>{l.label}</a>)}
          <small>© {new Date().getFullYear()} {name}</small>
        </div>
      </div>
    </footer>

    {viewer && <PhotoViewer src={viewer.src} alt={viewer.alt} onClose={() => { const back = viewer.opener; setViewer(null); back.focus?.(); }} />}
  </div>;
}

/** A native modal dialog: focus moves in, Escape closes, focus returns to the photo that opened it. */
/** Full-size flyer. Focus returns to the photo that opened it, also on iOS where a tapped button is not focused. */
function PhotoViewer({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
  }, []);
  return <dialog ref={dialog} className="sc-viewer" aria-label="Photo" onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <button type="button" className="sc-viewer-close" onClick={onClose} aria-label="Close photo"><X size={22} aria-hidden="true" /></button>
    <img src={src} alt={alt} />
  </dialog>;
}
