// Renders an Instant Feed Health result. Shared by the popup, the reader and the demo page.
import { el, clear } from './dom.js';
import { KINDS, KIND_LABELS } from './health.js';

/** `all` is the result of assessAll(); `kind` is the user's pick. */
export function renderHealth(root, all, kind) {
  clear(root);
  const r = all.byKind[kind];
  const m = all.measure;

  const pixelText = m.count
    ? `Tracking pixels: ${(Math.round(m.pixelsPerArticle * 10) / 10).toString()} per article. This is a weak signal: RSS strips most trackers, so a clean result is a floor, not a guarantee about the website.`
    : '';

  const others = KINDS.map((k, i) => [
    i ? ' · ' : '',
    k === kind ? el('strong', {}, `${KIND_LABELS[k]} ${all.byKind[k].score}`) : `${KIND_LABELS[k]} ${all.byKind[k].score}`,
  ]);

  root.append(
    el('div', { class: `health health-${r.verdict}`, role: 'group', 'aria-label': 'Feed health' },
      el('div', { class: 'health-head' },
        el('div', { class: 'health-score', 'aria-label': `Score ${r.score} out of 100` }, el('span', { class: 'num' }, r.score), el('span', { class: 'of' }, '/100')),
        el('div', {},
          el('div', { class: 'health-verdict' }, r.verdict === 'healthy' ? 'Healthy' : r.verdict === 'mixed' ? 'Mixed' : 'Poor'),
          el('div', { class: 'health-fresh' }, r.freshness))),
      el('p', { class: 'health-summary' }, r.summary),
      pixelText && el('p', { class: 'health-note' }, pixelText),
      el('p', { class: 'health-kinds' }, 'Same feed, judged as something else: ', others))
  );
}
