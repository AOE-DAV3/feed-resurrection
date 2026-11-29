// Show search matches with <mark>. Text is only ever added as text nodes, never parsed as HTML.
import { segments } from '../../core/search.js';

/** Text with its matching parts wrapped in <mark>, as a DocumentFragment. */
export function markText(text, terms) {
  const frag = document.createDocumentFragment();
  for (const part of segments(text, terms)) {
    if (part.hit) {
      const m = document.createElement('mark');
      m.textContent = part.text;
      frag.append(m);
    } else {
      frag.append(document.createTextNode(part.text));
    }
  }
  return frag;
}

/** Highlight matches inside an existing (already sanitised) element. Returns how many marks were added. */
export function highlightTree(root, terms) {
  if (!terms.length) return 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && n.parentElement.closest('mark') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  let count = 0;
  for (const node of nodes) {
    const parts = segments(node.nodeValue, terms);
    if (!parts.some((p) => p.hit)) continue;
    count += parts.filter((p) => p.hit).length;
    node.replaceWith(markText(node.nodeValue, terms));
  }
  return count;
}

/** Remove every <mark> inside root, keeping its text. */
export function clearMarks(root) {
  for (const m of root.querySelectorAll('mark')) m.replaceWith(document.createTextNode(m.textContent));
  root.normalize();
}
