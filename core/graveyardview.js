// Draws the graveyard's reports for a dead feed. Shared by the web app and the extension.
import { el } from './dom.js';
import { autopsy } from './wayback.js';

/** The autopsy report: one plain sentence per fact. */
export function autopsyView(f, { now = Date.now() } = {}) {
  const a = autopsy(f, { now });
  return el('div', { class: 'autopsy', role: 'group', 'aria-label': `Autopsy report: ${f.name}` },
    el('ul', {}, a.lines.map((l) => el('li', { dataset: { fact: l.key } }, l.text))));
}
