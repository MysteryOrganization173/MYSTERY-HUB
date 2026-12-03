import React from 'react';
import type {SiteContent} from '../../types';
import {churchRoutineShortcuts, type ChurchRoutineArea} from '../../config/sanctuary';
import {websiteSocialUrl} from '../../utils/websiteSocial';

/**
 * Sanctuary (V3.8): the Business Workspace Overview's "this week" shortcuts for a church website. Each button opens
 * the editor on the matching area; nothing is changed here, so every update is still a draft until published.
 */
export function ChurchRoutineShortcuts({content, onOpen}: {content?: Partial<SiteContent>; onOpen: (area: ChurchRoutineArea) => void}) {
  const shortcuts = churchRoutineShortcuts(content, websiteSocialUrl);
  return <section className="bw-glance" aria-labelledby="bw-church-title" data-church-shortcuts>
    <div className="bw-glance-head"><h2 id="bw-church-title">Keep your church page current</h2></div>
    <div className="bw-glance-group">
      <h3>Opens the editor · changes stay in your draft until you publish</h3>
      <ul className="bw-glance-list">{shortcuts.map(item => <li key={item.area}><button type="button" onClick={() => onOpen(item.area)}>
        <span className="bw-glance-label">{item.label}</span><strong>{item.value}</strong><small>{item.note}</small>
      </button></li>)}</ul>
    </div>
  </section>;
}
