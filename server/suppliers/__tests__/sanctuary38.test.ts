/**
 * Mystery Hub 3.8 Sanctuary: the church website design. Gatherings are ordinary saved items (the group is the day,
 * the tag is the owner's own time wording), the page shows times first, and nothing unsupported is claimed: no giving,
 * tithes, MoMo, private prayer requests, live players or invented church details. No new stored fields.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {WEBSITE_TEMPLATES} from '../../../src/data/templates.js';
import {mergeSiteWithTemplate, renderTemplateLayout} from '../../../src/utils/templateRendererUtils.js';
import {websiteStarter} from '../../../src/config/websiteStarters.js';
import {websiteTemplateItemFields} from '../../../src/config/websiteBuilder.js';
import {WEBSITE_STYLE_VARIANTS, isWebsiteStyleVariant, resolveWebsiteStyle} from '../../../src/config/websiteStyleVariants.js';
import {WEBSITE_SECTION_REGISTRY, resolveWebsiteSections} from '../../../src/config/websiteContentV5.js';
import {TEMPLATE_COPY, templateCopySlots} from '../../../src/config/websiteTemplateCopy.js';
import {churchDayIndex, churchItemPlacement, churchMediaPlatform, churchMinistries, churchRoutineShortcuts, churchServiceHighlights, churchServices, churchTimeMinutes, churchWatchLinks} from '../../../src/config/sanctuary.js';
import {validateWebsiteContentPatch} from '../../services/websiteValidation.js';
import {publicWebsiteContent} from '../../services/websitePublication.js';
import {VisualEditContext} from '../../../src/components/website/editor/VisualEditMarkers.js';
import {visualTargets, isVisualSelectHint} from '../../../src/utils/websiteVisualEditing.js';
import {websiteSocialUrl} from '../../../src/utils/websiteSocial.js';
import {WebsiteStoreLook} from '../../../src/components/website/editor/WebsiteStoreLook.js';
import {WebsiteExpectControl} from '../../../src/components/website/editor/WebsiteChurchControls.js';
import type {SiteContent, SiteSettings, TemplateItem} from '../../../src/types/index.js';

const sanctuary = WEBSITE_TEMPLATES.find(t => t.id === 'tmpl-grace-ministry')!;
const settings: SiteSettings = {primaryColor: '#1f2a44', accentColor: '#b45309', backgroundColor: '#faf7f2', fontFamily: 'font-sans', borderRadius: 'rounded-xl'};
const source = (path: string) => readFileSync(path, 'utf8');
const text = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const UNSUPPORTED = /tithe|donat|offering|MoMo|mobile money|giving|prayer request|confidential|live now|streaming now|testimon|members strong/i;

const gatherings: TemplateItem[] = [
  {id: 'g1', name: 'Celebration service', category: 'Sunday', tag: '10:00 am', desc: 'Praise and the Word.'},
  {id: 'g2', name: 'Youth ministry', category: 'Youth', desc: 'Ages 13 to 25.'},
  {id: 'g3', name: 'Bible study', category: 'wed', tag: '6:30 pm'},
  {id: 'g4', name: 'English service', category: 'Sundays', tag: '7:30 am'},
  {id: 'g5', name: 'All-night prayer', category: 'Last Friday of the month', tag: '10 pm – 4 am'},
  {id: 'g6', name: 'Choir', category: 'Music', tag: 'Saturdays 4 pm'},
  {id: 'g7', name: 'Prayer meeting', category: 'Monthly', tag: '5 am'},
];
const owner = (content: Partial<SiteContent> = {}) => ({businessName: 'Example Chapel', items: gatherings, styleVariant: 'welcome', ...content}) as SiteContent;
const render = (content?: Partial<SiteContent>, editing = false) => {
  const template = content ? mergeSiteWithTemplate(sanctuary, owner(content), settings) : sanctuary;
  const page = renderTemplateLayout(template);
  return renderToStaticMarkup(editing ? React.createElement(VisualEditContext.Provider, {value: visualTargets(template)}, page) : page);
};

test('a gathering with a day is a service, anything else is a ministry, in the owner’s own words', () => {
  assert.equal(churchDayIndex('Sunday'), 0);
  assert.equal(churchDayIndex('sundays'), 0);
  assert.equal(churchDayIndex('Wed'), 3);
  assert.equal(churchDayIndex('Last Friday of the month'), 5);
  assert.equal(churchDayIndex('Weekdays'), 7);
  assert.equal(churchDayIndex('Monthly'), 7);
  assert.equal(churchDayIndex('Youth'), -1);
  assert.equal(churchDayIndex(''), -1);
  assert.equal(churchDayIndex('Thursday'), 4, 'full names win over the three-letter prefix');
  const groups = churchServices(gatherings);
  assert.deepEqual(groups.map(g => g.day), ['Sunday', 'Wednesday', 'Last Friday of the month', 'Monthly'], 'Sunday first; plain day spellings share one heading; anything more keeps its wording');
  assert.deepEqual(churchServices([{id: 'f1', name: 'Prayer', category: 'Friday', tag: '6 pm'}, {id: 'f2', name: 'All-night', category: 'Last Friday of the month', tag: '10 pm'}]).map(g => g.day), ['Friday', 'Last Friday of the month'], 'a monthly Friday is never folded into every Friday');
  assert.deepEqual(groups[0].items.map(i => i.name), ['English service', 'Celebration service'], 'ordered by the first time written');
  assert.deepEqual(churchMinistries(gatherings).map(i => i.name), ['Youth ministry', 'Choir']);
  assert.equal(churchServiceHighlights(gatherings).length, 4, 'at most four times under the welcome photo');
  assert.equal(churchServiceHighlights(gatherings)[0].time, '7:30 am', 'the time is shown exactly as typed');
});

test('times are compared only to order services, never rewritten', () => {
  assert.equal(churchTimeMinutes('7:30 am'), 450);
  assert.equal(churchTimeMinutes('6pm'), 18 * 60);
  assert.equal(churchTimeMinutes('18.30'), 18 * 60 + 30);
  assert.equal(churchTimeMinutes('12 am'), 0);
  assert.equal(churchTimeMinutes('After first service'), 24 * 60, 'no time sorts last and keeps the owner’s order');
  assert.equal(churchServices([{id: 'a', name: 'A', category: 'Sunday', tag: 'after A'}, {id: 'b', name: 'B', category: 'Sunday', tag: 'later'}])[0].items[0].name, 'A');
});

test('watch links come only from https media links the owner already saves; nothing is embedded', () => {
  assert.deepEqual(churchMediaPlatform('https://www.youtube.com/@example'), {platform: 'youtube', label: 'YouTube'});
  assert.deepEqual(churchMediaPlatform('https://youtu.be/abc'), {platform: 'youtube', label: 'YouTube'});
  assert.equal(churchMediaPlatform('http://www.youtube.com/@example'), null, 'plain http is never offered');
  assert.equal(churchMediaPlatform('https://youtube.com.evil.example/x'), null, 'look-alike hosts are refused');
  assert.equal(churchMediaPlatform('https://example.org/live'), null);
  assert.equal(churchMediaPlatform('javascript:alert(1)'), null);
  const links = churchWatchLinks({ctaTarget: 'https://www.facebook.com/example/live', social: {facebook: 'example', instagram: 'example.ig'}}, websiteSocialUrl);
  assert.deepEqual(links.map(l => l.platform), ['facebook', 'instagram'], 'the main button’s Facebook link is not repeated by the Facebook account');
  assert.deepEqual(churchWatchLinks({ctaTarget: 'https://wa.me/233240000000'}, websiteSocialUrl), [], 'a WhatsApp button is not a watch link');
  const html = render({ctaTarget: 'https://www.youtube.com/@example', ctaLabel: 'Watch on YouTube', social: {instagram: 'example.ig'}});
  assert.match(text(html), /Follow on Instagram/, 'a social account is followed');
  assert.ok(!/Watch on Instagram|live|broadcast/i.test(text(html.slice(html.indexOf('id="watch"')))), 'and never presented as a live service');
  assert.ok(!/<iframe|<video|<audio|autoplay/i.test(html), 'no embedded or auto-loading players');
  assert.match(html, /Watch on YouTube/);
  for (const anchor of html.match(/<a [^>]*target="_blank"[^>]*>/g) || []) assert.match(anchor, /rel="noopener noreferrer"/);
});

test('the gallery demo is honest: times first, labelled examples, and no unsupported church claims', () => {
  const html = render();
  const words = text(html);
  assert.ok(!UNSUPPORTED.test(words), `unsupported claim in: ${words.match(UNSUPPORTED)?.[0]}`);
  assert.match(html, /class="sc-times"/);
  assert.ok(html.indexOf('class="sc-times"') < html.indexOf('id="about"'), 'service times come before the About section');
  assert.match(words, /This is an example website/);
  assert.match(words, /Example (photos|links)/);
  assert.ok(!/\+233|0(2|5)\d[ -]?\d{3}/.test(words), 'no invented phone numbers');
  assert.ok(!/GH₵|Price on request/.test(words), 'no prices on a church website');
  for (const item of sanctuary.items || []) assert.ok(!('specs' in item) && !item.price, `${item.name}: only fields an owner can save`);
  for (const feature of sanctuary.features) assert.ok(!UNSUPPORTED.test(feature) && !/livestream/i.test(feature), feature);
  assert.ok(!UNSUPPORTED.test(`${sanctuary.description} ${sanctuary.demoSubtext}`));
});

test('an owner’s published church shows their own words, never demo wording, examples or empty sections', () => {
  const html = render({gallery: [], features: [], ctaTarget: '', social: {}, items: [...gatherings, {id: 'x', name: 'Example gathering', category: 'Sunday', isExample: true}]});
  const words = text(html);
  assert.ok(!/Example (photos|links)|This is an example website|Each church adds/.test(words), 'demo labels stay in the gallery');
  // Empty sections stay in the markup (the editor canvas must equal the public page) but are hidden from visitors.
  assert.match(html, /id="watch" class="sc-sec" data-editor-only=""/, 'no visible Watch section without links');
  assert.match(html, /id="photos" class="sc-sec" data-editor-only=""/, 'no visible Photos section without photos');
  const css = source('src/components/website/templates/SanctuaryTemplateView.tsx');
  assert.ok(css.includes('.sc [data-editor-only]{display:none!important}'), 'hidden with a selector every browser understands');
  assert.ok(css.includes('.visual-selection-surface .sc [data-editor-only]{display:block!important}'), 'and shown only on the editing canvas');
  assert.ok(!/:not\([^)]*\s[^)]*\)/.test(css.slice(0, css.indexOf('`;'))), 'no complex :not() that older Android and KaiOS browsers would drop');
  assert.ok(!/href="#watch"|href="#photos"/.test(html.slice(0, html.indexOf('<main'))), 'and they are left out of the navigation');
  assert.ok(!/Spintex|Grace City/.test(words), 'the sample address and name never fill an owner’s empty fields');
  assert.match(words, /10 pm – 4 am/);
  assert.match(words, /Saturdays 4 pm/, 'a ministry shows the time its owner wrote');
  assert.ok(!/data-visual-area/.test(html), 'editor regions never reach visitors');
  assert.ok(!UNSUPPORTED.test(words));
});

test('flyers keep their full shape and open in a viewer; visit details use the owner’s contacts', () => {
  const html = render({gallery: ['https://res.cloudinary.com/da6oeat7m/image/upload/v1/owner-uploads/flyer.jpg'], whatsapp: '+233 24 000 0000', phone: '+233 24 000 0000', location: 'Community 18, Tema', features: ['Services last about two hours.']});
  assert.match(html, /class="sc-photos"/);
  assert.match(source('src/components/website/templates/SanctuaryTemplateView.tsx'), /\.sc-photo img\{[^}]*height:auto/, 'gallery images are never cropped to a box');
  assert.match(html, /https:\/\/wa\.me\/233240000000/);
  assert.match(html, /data-website-event="whatsapp_click"/);
  assert.match(html, /href="tel:\+233240000000"/);
  assert.match(html, /google\.com\/maps/);
  assert.match(text(html), /Services last about two hours\./);
});

test('editing marks the regions that are changed in one place, and the frame accepts only those', () => {
  const html = render({gallery: ['https://res.cloudinary.com/da6oeat7m/image/upload/v1/owner-uploads/flyer.jpg']}, true);
  for (const area of ['items', 'media', 'watch', 'visit']) assert.match(html, new RegExp(`data-visual-area="${area}"`));
  for (const hint of ['settings', 'pricing', 'area:items', 'area:media', 'area:watch', 'area:visit']) assert.ok(isVisualSelectHint(hint), hint);
  for (const hint of ['area:bundles', 'area:', 'area:history', 'publish', '', null, 3]) assert.ok(!isVisualSelectHint(hint), String(hint));
});

test('three church styles, chosen through the existing validated style field', () => {
  assert.deepEqual(WEBSITE_STYLE_VARIANTS.church.map(s => s.id), ['welcome', 'gathering', 'heritage']);
  for (const id of ['welcome', 'gathering', 'heritage']) {
    assert.ok(isWebsiteStyleVariant(id));
    assert.doesNotThrow(() => validateWebsiteContentPatch({styleVariant: id}));
    assert.match(render({styleVariant: id}), new RegExp(`class="sc sc-${id}"`));
  }
  assert.equal(resolveWebsiteStyle('church', undefined, true), 'welcome', 'an existing church without a choice gets Welcome');
  assert.equal(resolveWebsiteStyle('church', 'market', true), 'welcome', 'a Data Store style never leaks into a church');
  const picker = renderToStaticMarkup(React.createElement(WebsiteStoreLook, {layout: 'church', value: 'heritage', onChange() {}}));
  assert.equal((picker.match(/role="radio"/g) || []).length, 3);
  assert.match(picker, /Website style/);
  assert.ok(!/bundles|checkout/i.test(text(picker)), 'church wording, not Data Store wording');
});

test('sections, copy and gatherings use contracts the server already validates', () => {
  const ids = WEBSITE_SECTION_REGISTRY.church.map(s => s.id);
  assert.deepEqual(ids, ['header', 'hero', 'welcome', 'services', 'ministries', 'watch', 'gallery', 'visit', 'footer']);
  for (const essential of ['services', 'visit']) assert.ok(resolveWebsiteSections('church', {hidden: [essential]}).find(s => s.id === essential)!.visible, `${essential} cannot be hidden`);
  assert.equal(resolveWebsiteSections('church', {hidden: ['watch']}).find(s => s.id === 'watch')!.visible, false);
  assert.doesNotThrow(() => validateWebsiteContentPatch({copy: {'church.verse': '“For where two or three gather…”', 'church.verseRef': 'Matthew 18:20', 'church.itemsHeading': 'Order of worship'}}));
  assert.throws(() => validateWebsiteContentPatch({copy: {'church.verseRef': 'x'.repeat(51)}}), 'slot limits apply');
  assert.doesNotThrow(() => validateWebsiteContentPatch({copy: {'church.itemButton': 'Find out more'}}), 'older saved copy still validates');
  assert.ok(!templateCopySlots(sanctuary).some(([slot]) => slot === 'itemButton'), 'but the retired card button is not offered for editing');
  assert.ok(TEMPLATE_COPY.church.verse);
  assert.throws(() => validateWebsiteContentPatch({copy: {'church.donateHeading': 'Give'}} as any));
  assert.deepEqual(websiteTemplateItemFields('tmpl-grace-ministry'), ['name', 'category', 'tag', 'desc', 'image'], 'no price field for a church');
  assert.doesNotThrow(() => validateWebsiteContentPatch({items: gatherings, features: ['Services last about two hours.']}));
  assert.throws(() => validateWebsiteContentPatch({features: Array.from({length: 11}, () => 'Come as you are.')}), 'What to expect keeps the existing ten-note limit');
  assert.throws(() => validateWebsiteContentPatch({items: [{id: 'z', name: 'Service', specs: ['Sunday 7:30']}]} as any), 'there is still no specs field to fake service times with');
});

test('a new church website starts with example gatherings to review, no invented times, and Welcome', () => {
  const starter = websiteStarter('tmpl-grace-ministry', 'Example Chapel');
  assert.equal(starter.content.styleVariant, 'welcome');
  assert.equal(starter.content.items!.length, 3);
  for (const item of starter.content.items!) {
    assert.equal(item.isExample, true);
    assert.ok(!item.price && !item.tag, `${item.name}: no price and no invented time`);
  }
  assert.ok(starter.content.items!.some(i => churchDayIndex(i.category) >= 0) && starter.content.items!.some(i => churchDayIndex(i.category) < 0), 'shows both a service and a ministry');
  assert.ok(!UNSUPPORTED.test(JSON.stringify(starter.content)));
});

test('publishing carries the church details visitors need and drops examples', () => {
  const published = publicWebsiteContent({
    ...owner({features: ['Come as you are.'], gallery: ['https://res.cloudinary.com/da6oeat7m/image/upload/v1/owner-uploads/flyer.jpg'], copy: {'church.verse': 'Psalm 122:1'}, hours: {days: Array.from({length: 7}, () => ({closed: true}))}}),
    items: [...gatherings, {id: 'x', name: 'Example', category: 'Sunday', isExample: true}],
  } as any);
  assert.equal(published.items!.length, gatherings.length);
  assert.equal(published.items![0].tag, '10:00 am');
  assert.deepEqual(published.features, ['Come as you are.']);
  assert.equal(published.gallery!.length, 1);
  assert.equal(published.copy!['church.verse'], 'Psalm 122:1');
  assert.ok(published.hours);
});

test('the editor asks a church for a day and a time, never a price, and says where it will appear', () => {
  assert.equal(churchItemPlacement('Sunday'), 'Visitors see this under Service times, on Sunday.');
  assert.equal(churchItemPlacement('Monthly'), 'Visitors see this under Service times.');
  assert.equal(churchItemPlacement('Youth'), 'Visitors see this under Ministries & groups.');
  assert.match(churchItemPlacement(''), /Add a day such as Sunday/);
  const panel = source('src/components/website/editor/WebsiteItemPanel.tsx');
  assert.match(panel, /label="Day or group"/);
  assert.match(panel, /label="Time"/);
  assert.match(panel, /\{!church && fields\.includes\('category'\)/, 'the generic group field is replaced for a church');
  assert.match(panel, /\{!church && fields\.includes\('tag'\)/, 'and so is the badge field');
  assert.match(panel, /day and time to a gathering your church really holds/);
  const expect = text(renderToStaticMarkup(React.createElement(WebsiteExpectControl, {notes: ['Come as you are.'], onChange() {}})));
  assert.match(expect, /What to expect/);
  assert.match(expect, /Only write what is true for your church/);
  assert.ok(!/\d{1,2}(:\d{2})?\s?(am|pm)/i.test(expect), 'note ideas never invent service times');
});

test('Business Workspace shortcuts count saved content only and open existing editor areas', () => {
  const shortcuts = churchRoutineShortcuts({items: [...gatherings, {id: 'x', name: 'Example', category: 'Sunday', isExample: true}], gallery: ['a', 'b'], social: {facebook: 'example'}, features: []}, websiteSocialUrl);
  assert.deepEqual(shortcuts.map(s => s.area), ['items', 'media', 'social', 'hours']);
  assert.equal(shortcuts[0].value, '5 services', 'examples are not counted');
  assert.equal(shortcuts[0].note, '2 ministries');
  assert.equal(shortcuts[1].value, '2 of 6');
  assert.equal(shortcuts[2].value, '1 link');
  assert.equal(shortcuts[3].value, 'Not started');
  const dashboard = source('src/components/website/WebsiteBusinessDashboard.tsx');
  assert.match(dashboard, /site\.template_id==='tmpl-grace-ministry'&&websiteLayoutMode\(site\.template_id,site\.content_json as any\)==='template'&&<ChurchRoutineShortcuts/);
  assert.match(source('src/context/AppContext.tsx'), /options\.section && !options\.publish/, 'a shortcut never opens straight into publishing');
});

test('the optional scripture starts empty for an owner, so the demo verse can never be saved by accident', () => {
  const owned = visualTargets(mergeSiteWithTemplate(sanctuary, owner(), settings));
  const verse = owned.find(t => t.id === 'copy:church.verse')!, ref = owned.find(t => t.id === 'copy:church.verseRef')!;
  assert.equal(verse.value, '');
  assert.equal(ref.value, '');
  assert.equal(verse.optional, true);
  assert.equal(owned.find(t => t.id === 'copy:church.itemsHeading')!.optional, undefined, 'other wording keeps the design fallback');
  const gallery = visualTargets(sanctuary).find(t => t.id === 'copy:church.verse')!;
  assert.match(gallery.value, /two or three/);
  assert.match(source('src/components/website/editor/VisualField.tsx'), /Optional\. Leave it empty and it is not shown\./);
});
