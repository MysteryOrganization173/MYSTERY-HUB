import React, {useEffect, useState} from 'react';
import {Plus, Trash2} from 'lucide-react';

const MAX_NOTES = 10, NOTE_LENGTH = 80;
const IDEAS = [
  'Services last about two hours.',
  'Come as you are.',
  'Children’s church runs during the main service.',
  'Parking is available beside the church.',
  'Ushers at the entrance will help you find a seat.',
];

/**
 * Sanctuary (V3.8): "What to expect" on the Plan your visit section, saved in the website's existing `features` list
 * (at most 10 notes of 80 characters, the limits the server already enforces). Ideas are plain starting points with
 * no times or claims about a specific church; nothing is added until the owner taps one.
 */
export function WebsiteExpectControl({notes, onChange}: {notes?: string[]; onChange: (next: string[]) => void}) {
  // The draft keeps rows being typed (including an empty new row); every change is saved straight away, and only a
  // change from elsewhere (Undo, another tab, a restored version) replaces what is on screen.
  const clean = (rows: string[]) => rows.map(n => n.replace(/[<>]/g, '')).filter(n => n.trim());
  const [draft, setDraft] = useState<string[]>(notes || []);
  const saved = JSON.stringify(notes || []);
  useEffect(() => {setDraft(current => JSON.stringify(clean(current)) === saved ? current : notes || []);}, [saved]);
  const commit = (next: string[]) => {setDraft(next); onChange(clean(next));};
  const unused = IDEAS.filter(idea => !draft.includes(idea));
  return <section className="space-y-3" aria-labelledby="expect-title" data-expect-editor>
    <div>
      <h3 id="expect-title" className="font-bold text-sm text-white">What to expect</h3>
      <p className="text-xs text-slate-400 mt-1">Short notes for first-time visitors under Plan your visit: how long services last, what people wear, children, parking. Only write what is true for your church.</p>
    </div>
    {draft.length > 0 && <ol className="space-y-2">
      {draft.map((note, i) => <li key={i} className="flex gap-2 items-start">
        <label className="sr-only" htmlFor={`expect-${i}`}>Note {i + 1}</label>
        <input id={`expect-${i}`} type="text" maxLength={NOTE_LENGTH} value={note} enterKeyHint="done" autoComplete="off"
          onChange={e => commit(draft.map((n, j) => j === i ? e.target.value : n))} onKeyDown={e => {if (e.key === 'Enter') {e.preventDefault(); e.currentTarget.blur();}}}
          className="visual-input flex-1 min-w-0"/>
        <button type="button" className="visual-icon-button shrink-0" aria-label={`Remove note ${i + 1}`} onClick={() => commit(draft.filter((_, j) => j !== i))}><Trash2 size={16} aria-hidden="true"/></button>
      </li>)}
    </ol>}
    {draft.length < MAX_NOTES && <button type="button" className="visual-secondary-button" onClick={() => setDraft([...draft, ''])}><Plus size={16} aria-hidden="true"/>Add a note</button>}
    {draft.length < MAX_NOTES && unused.length > 0 && <div className="copy-ideas" role="group" aria-label="Note ideas">
      <p>Ideas · tap one, then make it true for your church</p>
      <ul>{unused.slice(0, MAX_NOTES - draft.length).map(idea => <li key={idea}><button type="button" onClick={() => commit([...draft, idea])}>{idea}</button></li>)}</ul>
    </div>}
  </section>;
}
