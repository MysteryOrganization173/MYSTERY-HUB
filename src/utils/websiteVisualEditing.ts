import { matchedDataStoreArtwork } from './dataResellerArtwork.js';
import type { SiteContent, SiteSettings, WebsiteTemplate } from '../types';
import { SECTION_REGISTRY, type SectionData } from '../config/websiteBuilder';
import { sanitizeUrl } from '../../server/types/website';
import { websiteItemVocabulary } from '../config/websiteStarters';
import { templateCopyOptional, templateCopySlots, templateCopyText } from '../config/websiteTemplateCopy';
import {safeWebsiteText, safeWebsiteUrl, validateWebsiteContentPatch} from '../../server/services/websiteValidation';

export type VisualControl = 'text' | 'body' | 'image' | 'email' | 'phone' | 'url' | 'color' | 'item';
export interface VisualTarget {
  id: string;
  label: string;
  control: VisualControl;
  maxLength: number;
  source: { kind: 'content'; field: keyof SiteContent } | { kind: 'section'; sectionId: string; field: keyof SectionData } | { kind: 'settings'; field: keyof SiteSettings } | { kind: 'item'; itemId: string } | { kind: 'copy'; key: string };
  value: string;
  /** A design wording that is shown only when the owner writes it. */
  optional?: boolean;
  inherited?: boolean;
  destinationId?: string;
}
export const sectionTargetId = (sectionId: string, field: keyof SectionData) => `section:${sectionId}:${field}`;

/** A finite schema map, never a path evaluator. Section edits always create a local override. */
export function visualTargets(t: WebsiteTemplate): VisualTarget[] {
  const c = t.siteContent || {}, targets: VisualTarget[] = [];
  const field = (name: keyof SiteContent, label: string, control: VisualControl, maxLength: number, fallback = '') => {
    targets.push({ id: `content:${name}`, label, control, maxLength, source: { kind: 'content', field: name }, value: String(c[name] ?? fallback) });
  };
  field('businessName', 'Business name', 'text', 100, t.demoBusinessName);
  field('logoUrl', 'Logo', 'image', 500);
  field('phone', 'Phone number', 'phone', 30);
  field('whatsapp', 'WhatsApp number', 'phone', 30);
  field('email', 'Email address', 'email', 100);
  field('location', 'Location', 'text', 150, t.location);
  if (!t.composition) {
    field('tagline', 'Main heading', 'text', 150, t.demoHeroTagline);
    field('aboutText', 'Short description', 'body', 2000, t.demoSubtext);
    field('heroImage', 'Main photo', 'image', 500, t.heroImage);
    field('ctaLabel', 'Main button text', 'text', 50, 'Contact us');
    if (t.id !== 'tmpl-data-reseller') {
      field('ctaTarget', 'Button link', 'url', 500);
      targets.find(x => x.id === 'content:ctaLabel')!.destinationId = 'content:ctaTarget';
      // Menu dishes, services, rooms and products open the item editor, not a single text field.
      const word = websiteItemVocabulary(t.id).singular;
      for (const item of c.items || []) if (item.id) targets.push({ id: `item:${item.id}`, label: `${word} · ${item.name}`, control: 'item', maxLength: 0, source: { kind: 'item', itemId: item.id }, value: item.name });
    }
    // The design's own headings and labels. Leaving one empty brings back the design's wording.
    for (const [key, slot] of templateCopySlots(t)) targets.push({ id: `copy:${key}`, label: slot.label, control: slot.max > 100 ? 'body' : 'text', maxLength: slot.max, source: { kind: 'copy', key }, ...(slot.optional ? { optional: true } : {}), value: (slot.optional ? templateCopyOptional : templateCopyText)(t, key.slice(key.indexOf('.') + 1)) });
  } else for (const s of t.composition.sections.filter(s => s.enabled)) {
    const add = (name: keyof SectionData, label: string, control: VisualControl, fallback = '') => targets.push({
      id: sectionTargetId(s.id, name), label: `${SECTION_REGISTRY[s.type].label} · ${label}`, control,
      maxLength: control === 'body' ? 2000 : control === 'url' || control === 'image' ? 500 : 150,
      source: { kind: 'section', sectionId: s.id, field: name },
      value: String(s.data[name] ?? fallback), inherited: s.data[name] === undefined,
    });
    if (!['header', 'footer'].includes(s.type)) add('heading', 'Heading', 'text', s.type === 'hero' ? c.tagline ?? t.demoHeroTagline : SECTION_REGISTRY[s.type].label);
    if (s.type !== 'header') add('body', 'Description', 'body', ['hero', 'about'].includes(s.type) ? c.aboutText ?? t.demoSubtext : s.type === 'location' ? c.location ?? '' : s.type === 'footer' ? c.businessName ?? t.demoBusinessName : '');
    if (s.type === 'hero' || s.data.image) add('image', 'Image', 'image', s.type === 'hero' ? c.heroImage || t.heroImage : '');
    if (['hero', 'contact'].includes(s.type) || s.data.ctaLabel) {
      add('ctaLabel', 'Button text', 'text', s.type === 'hero' ? c.ctaLabel ?? 'Contact us' : 'Contact us');
      // The managed catalog destination is fixed by the renderer, not editable commerce.
      if (!(t.id === 'tmpl-data-reseller' && s.type === 'hero')) {
        add('ctaUrl', 'Button link', 'url', s.type === 'hero' ? c.ctaTarget ?? '' : '');
        targets.find(x => x.id === sectionTargetId(s.id, 'ctaLabel'))!.destinationId = sectionTargetId(s.id, 'ctaUrl');
      }
    }
  }
  for (const [name, label] of [['primaryColor', 'Primary color'], ['accentColor', 'Accent color'], ['backgroundColor', 'Background color']] as const) {
    targets.push({ id: `settings:${name}`, label, control: 'color', maxLength: 7, source: { kind: 'settings', field: name }, value: name === 'accentColor' ? t.accentColor : t.colorScheme?.[name === 'primaryColor' ? 'primary' : 'background'] || '#ffffff' });
  }
  return targets;
}
export function visualValueError(target: VisualTarget, value: string): string {
  if (target.control === 'item') return '';
  if (value.length > target.maxLength) return `Use no more than ${target.maxLength} characters.`;
  if (/[<>]/.test(value)) return 'Use plain text without HTML tags.';
  if (target.control === 'color' && !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) return 'Use a hex color such as #2563eb.';
  if (target.control === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Enter a valid email address.';
  if (['url', 'image'].includes(target.control) && value && (!sanitizeUrl(value) || (target.control === 'image' && !/^(https?:\/\/|\/(?!\/))/.test(value)))) return 'Use a safe website address or supported relative link.';
  try {
    if (target.source.kind === 'content') validateWebsiteContentPatch({[target.source.field]:value});
    if (target.source.kind === 'copy') validateWebsiteContentPatch({copy: {[target.source.key]: value}});
    if (target.source.kind === 'section') {
      safeWebsiteText(value,target.maxLength);
      if (target.control === 'image') safeWebsiteUrl(value);
    }
  } catch (error) {return error instanceof Error ? error.message : 'Check this value.';}
  return '';
}
export function applyVisualValue(content: SiteContent, settings: SiteSettings, template: WebsiteTemplate, id: string, value: string): {content: SiteContent; settings: SiteSettings} | null {
  const target = visualTargets(template).find(t => t.id === id);
  if (!target || target.source.kind === 'item' || visualValueError(target, value)) return null;
  if (target.source.kind === 'settings') return {content, settings: {...settings, [target.source.field]: value}};
  if (target.source.kind === 'content') {
    // Removing a Data store's photo restores the artwork matching the current colours (V7.4), never an empty hero or the legacy banner.
    const next = target.source.field === 'heroImage' && template.layoutType === 'reseller' && !value.trim() ? matchedDataStoreArtwork(settings) : value;
    return {content: {...content, [target.source.field]: next}, settings};
  }
  if (target.source.kind === 'copy') {
    const copy = {...content.copy};
    if (value.trim()) copy[target.source.key] = value; else delete copy[target.source.key];
    return {content: {...content, copy}, settings};
  }
  const {sectionId, field} = target.source;
  const composition = content.composition ?? template.composition;
  if (!composition?.sections.some(s => s.id === sectionId && s.enabled)) return null;
  return {content: {...content, composition: {...composition, sections: composition.sections.map(s => s.id === sectionId ? {...s, data: {...s.data, [field]: value}} : s)}}, settings};
}

export interface VisualFrameIdentity {channel: string; siteId: string; templateId: string}
export function matchesVisualMessage(event: Pick<MessageEvent, 'origin' | 'source' | 'data'>, origin: string, source: MessageEventSource | null, identity: VisualFrameIdentity, type: string): boolean {
  const d = event.data;
  return !!source && event.origin === origin && event.source === source && !!d && d.type === type && d.channel === identity.channel && d.siteId === identity.siteId && d.templateId === identity.templateId;
}

/**
 * V3.8: a design can mark a region that is edited in one place of All Settings (`data-visual-area`). Tapping it
 * names that place instead of the generic notice. The list is closed so a frame message can never open anything else.
 */
export const VISUAL_AREAS = ['items', 'media', 'watch', 'visit'] as const;
export type VisualArea = typeof VISUAL_AREAS[number];
export type VisualSelectHint = 'settings' | 'pricing' | `area:${VisualArea}`;
export const isVisualSelectHint = (value: unknown): value is VisualSelectHint =>
  value === 'settings' || value === 'pricing' || (typeof value === 'string' && value.startsWith('area:') && (VISUAL_AREAS as readonly string[]).includes(value.slice(5)));
