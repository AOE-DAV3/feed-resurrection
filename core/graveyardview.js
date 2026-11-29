// Draws the graveyard's reports for a dead feed. Shared by the web app and the extension.
import { el } from './dom.js';
import { autopsy, certificate } from './wayback.js';

/** Marks a resurrected feed or post wherever it appears, so it is never taken for a live one. */
export const BADGE = 'RESURRECTED';
export const badge = () => el('span', { class: 'badge-resurrected' }, BADGE);

/** The autopsy report: one plain sentence per fact. */
export function autopsyView(f, { now = Date.now() } = {}) {
  const a = autopsy(f, { now });
  return el('div', { class: 'autopsy', role: 'group', 'aria-label': `Autopsy report: ${f.name}` },
    el('ul', {}, a.lines.map((l) => el('li', { dataset: { fact: l.key } }, l.text))));
}

/** The resurrection certificate. */
export function certificateView(f) {
  const c = certificate(f);
  return el('div', { class: 'certificate', role: 'group', 'aria-label': `Resurrection certificate: ${c.name}` },
    el('p', { class: 'cert-title' }, 'Certificate of resurrection'),
    el('p', { class: 'cert-name' }, c.name, ' ', badge()),
    el('dl', {}, c.rows.map(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
    el('p', { class: 'cert-line' }, c.line));
}
