import React, {useEffect, useRef, useState} from 'react';
import {Check, ChevronLeft, ChevronRight, Plus, Trash2} from 'lucide-react';
import type {TemplateItem} from '../../../types';
import {WebsiteImageField} from './WebsiteImageField';
import {WebsiteItemExtras} from './WebsiteV5Controls';
import {priceHint} from '../../../utils/websiteOrderList';
import {CHURCH_DAYS, churchDayIndex} from '../../../config/sanctuary';
import './visualEditor.css';

type ItemField = 'name' | 'price' | 'category' | 'desc' | 'tag';
const LIMITS: Record<ItemField, number> = {name: 100, price: 40, category: 50, desc: 300, tag: 40};
const touchFirst = () => typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

function ItemInput({item, field, label, hint, placeholder, multiline, suggestions, onChange}: {item: TemplateItem; field: ItemField; label: string; hint?: string; placeholder?: string; multiline?: boolean; suggestions?: string[]; onChange: (patch: Partial<TemplateItem>) => void}) {
  const [value, setValue] = useState(item[field] || ''), [error, setError] = useState('');
  useEffect(() => {setValue(item[field] || ''); setError('');}, [item.id, item[field]]);
  const id = `item-${field}`, describedBy = [error ? `${id}-error` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined;
  const change = (next: string) => {
    setValue(next);
    const problem = /[<>]/.test(next) ? 'Use plain text without HTML tags.' : field === 'name' && !next.trim() ? 'Give it a name, or remove it.' : '';
    setError(problem);
    if (!problem) onChange({[field]: next});
  };
  const finish = (event: React.KeyboardEvent<HTMLInputElement>) => {if (event.key === 'Enter') {event.preventDefault(); event.currentTarget.blur();}};
  return <div className="visual-field">
    <div className="visual-field-label"><label htmlFor={id}>{label}</label>{multiline && <span>{value.length}/{LIMITS[field]}</span>}</div>
    {multiline
      ? <textarea id={id} rows={3} maxLength={LIMITS[field]} value={value} placeholder={placeholder} onChange={e => change(e.target.value)} className="visual-input" aria-invalid={!!error} aria-describedby={describedBy}/>
      : <input id={id} type="text" enterKeyHint="done" autoComplete="off" maxLength={LIMITS[field]} value={value} placeholder={placeholder} onChange={e => change(e.target.value)} onKeyDown={finish} className="visual-input" aria-invalid={!!error} aria-describedby={describedBy} list={suggestions?.length ? `${id}-suggestions` : undefined}/>}
    {!!suggestions?.length && <datalist id={`${id}-suggestions`}>{suggestions.map(s => <option key={s} value={s}/>)}</datalist>}
    {error && <p id={`${id}-error`} role="alert" className="visual-field-error">{error} Your draft keeps the last name.</p>}
    {hint && !error && <p id={`${id}-hint`} className="visual-field-hint">{hint}</p>}
  </div>;
}

/** The button on every card is one design label, so it is edited once for all of them. */
function CardButtonInput({value, max, onChange, lower}: {value: string; max: number; onChange: (value: string) => void; lower: string}) {
  const [text, setText] = useState(value);
  useEffect(() => {setText(current => current.trim() ? value : current);}, [value]);
  return <div className="visual-field">
    <div className="visual-field-label"><label htmlFor="item-card-button">Button on all {lower}</label></div>
    <input id="item-card-button" type="text" enterKeyHint="done" autoComplete="off" maxLength={max} value={text} onChange={e => {const next = e.target.value.replace(/[<>]/g, ''); setText(next); onChange(next);}} className="visual-input"/>
    <p className="visual-field-hint">Leave it empty to use the design’s wording.</p>
  </div>;
}

/**
 * Sanctuary: a gathering's day (or the group it is for) and its time, in the church's own words. The line under the
 * fields says where visitors will find it, so the owner never has to learn the rule that a day makes it a service.
 */
function ChurchWhen({item, groups, onChange}: {item: TemplateItem; groups: string[]; onChange: (patch: Partial<TemplateItem>) => void}) {
  const day = churchDayIndex(item.category);
  const where = !(item.category || '').trim() ? 'Add a day such as Sunday to list it under Service times, or a group such as Youth to list it under Ministries.'
    : day >= 0 ? `Visitors see this under Service times${day < 7 ? `, on ${CHURCH_DAYS[day]}` : ''}.` : 'Visitors see this under Ministries & groups.';
  const suggestions = [...new Set([...CHURCH_DAYS, ...groups, 'Youth', 'Children', 'Women', 'Men', 'Choir'])].filter(g => g !== item.category);
  return <>
    <ItemInput item={item} field="category" label="Day or group" placeholder="e.g. Sunday, Wednesday or Youth" hint={where} suggestions={suggestions} onChange={onChange}/>
    <ItemInput item={item} field="tag" label="Time" placeholder="e.g. 7:30 am or 10 pm – 4 am" hint={day >= 0 ? 'Write it the way your church says it. It appears exactly as you type it.' : 'Optional for a ministry, for example Saturdays at 4 pm.'} onChange={onChange}/>
  </>;
}

/**
 * Edits one menu dish, service, room or product in place on the canvas. Example items carry the
 * explicit keep/remove decision the publish gate asks for, right where the owner is looking.
 */
export function WebsiteItemPanel({item, index, total, word, fields, layout = '', pinnedCount = 0, groups = [], siteId, token, busy, cardButton, onChange, onKeep, onRemove, onAdd, onPrevious, onNext, onDone}: {
  item: TemplateItem; index: number; total: number; word: {singular: string; plural: string; many: string}; fields: string[]; layout?: string; pinnedCount?: number; groups?: string[]; siteId: string; token: string; busy: boolean;
  cardButton?: {value: string; max: number; onChange: (value: string) => void};
  onChange: (patch: Partial<TemplateItem>) => void; onKeep: () => void; onRemove: () => void; onAdd: () => void; onPrevious: () => void; onNext: () => void; onDone: () => void;
}) {
  const church = layout === 'church';
  const root = useRef<HTMLElement>(null), heading = useRef<HTMLHeadingElement>(null);
  const lower = word.singular.toLowerCase();
  useEffect(() => {
    const field = root.current?.querySelector<HTMLElement>('input');
    if (field && !touchFirst()) field.focus({preventScroll: true}); else heading.current?.focus({preventScroll: true});
  }, [item.id]);
  useEffect(() => {
    const viewport = window.visualViewport;
    const resize = () => {
      root.current?.style.setProperty('--visual-available-height', `${viewport?.height || window.innerHeight}px`);
      root.current?.style.setProperty('--visual-keyboard-offset', `${Math.max(0, window.innerHeight - (viewport?.height || window.innerHeight) - (viewport?.offsetTop || 0))}px`);
    };
    resize(); viewport?.addEventListener('resize', resize); viewport?.addEventListener('scroll', resize);
    return () => {viewport?.removeEventListener('resize', resize); viewport?.removeEventListener('scroll', resize);};
  }, []);
  return <aside ref={root} role="dialog" aria-modal="false" aria-labelledby="visual-item-title" className="visual-context-panel is-item" onKeyDown={e => {if (e.key === 'Escape') {e.stopPropagation(); onDone();}}}>
    <div className="visual-context-grabber" aria-hidden="true"/>
    <div className="visual-context-header">
      {total > 1 && <button type="button" onClick={onPrevious} aria-label={`Previous ${lower}`} className="visual-icon-button"><ChevronLeft size={20}/></button>}
      <div className="visual-context-title">
        <h3 id="visual-item-title" ref={heading} tabIndex={-1}>{word.singular} {index + 1} of {total}</h3>
        <p>{word.plural}</p>
      </div>
      {total > 1 && <button type="button" onClick={onNext} aria-label={`Next ${lower}`} className="visual-icon-button"><ChevronRight size={20}/></button>}
      <button type="button" onClick={onDone} className="visual-done-button">Done</button>
    </div>
    <div className="visual-context-fields" inert={busy}>
      {item.isExample && <div className="visual-example-note" role="group" aria-labelledby="visual-example-title">
        <strong id="visual-example-title">Example {lower}</strong>
        <p>{church ? 'We added this so your page doesn’t start empty. Change the name, day and time to a gathering your church really holds, then keep it, or remove it.' : 'We added this so your page doesn’t start empty. Change the name, price and photo to something you really offer, then keep it, or remove it.'} Examples must be kept or removed before you publish.</p>
        <div className="visual-example-actions">
          <button type="button" onClick={onKeep} className="visual-primary-button"><Check size={17}/>Keep this {lower}</button>
          <button type="button" onClick={onRemove} className="visual-secondary-button">Remove</button>
        </div>
      </div>}
      <ItemInput item={item} field="name" label="Name" onChange={onChange}/>
      {church && <ChurchWhen item={item} groups={groups} onChange={onChange}/>}
      {fields.includes('price') && <ItemInput item={item} field="price" label="Price (optional)" placeholder="e.g. 45 or GH₵ 45" hint={priceHint(item.price)} onChange={onChange}/>}
      {fields.includes('desc') && <ItemInput item={item} field="desc" label="Description" multiline onChange={onChange}/>}
      {fields.includes('image') && <div className="visual-field"><WebsiteImageField label="Photo" value={item.image || ''} siteId={siteId} token={token} onChange={image => onChange({image})}/></div>}
      {['nightkitchen','boutique','restaurant','ecommerce'].includes(layout) && <WebsiteItemExtras item={item} layout={layout} siteId={siteId} token={token} pinnedCount={pinnedCount} onChange={onChange}/>}
      {!church && fields.includes('category') && <ItemInput item={item} field="category" label="Group (optional)" hint={groups.length ? `Pick a group you already use, or type a new one. Visitors filter your ${word.many} by group.` : `For example Mains or Drinks. Visitors filter your ${word.many} by group.`} suggestions={groups.filter(g => g !== item.category)} onChange={onChange}/>}
      {!church && fields.includes('tag') && <ItemInput item={item} field="tag" label="Label (optional)" placeholder="e.g. New or Popular" hint="A short badge on the card. Only add one that is true." onChange={onChange}/>}
      {cardButton && <CardButtonInput {...cardButton} lower={word.many}/>}
      <div className="visual-item-footer">
        <button type="button" onClick={onAdd} className="visual-link-button"><Plus size={16}/>Add a {lower}</button>
        {!item.isExample && <button type="button" onClick={onRemove} className="visual-link-button is-danger"><Trash2 size={16}/>Remove this {lower}</button>}
      </div>
    </div>
  </aside>;
}
