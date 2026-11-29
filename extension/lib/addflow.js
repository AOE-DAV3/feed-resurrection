// The "paste a feed" form with Instant Feed Health. Used by the popup and the reader.
import { el, clear } from '../../core/dom.js';
import { fetchFeed } from '../../core/fetcher.js';
import { assessAll, guessKind, KINDS, KIND_LABELS } from '../../core/health.js';
import { renderHealth } from '../../core/healthview.js';
import { addFeed, saveArticles, listFolders } from './store.js';
import { pushNow } from './syncer.js';

export function mountAddForm(root, { onSubscribed } = {}) {
  let fetched = null; // { feed, url, all }
  let kindTouched = false;

  const input = el('input', { type: 'text', inputmode: 'url', id: 'add-url', placeholder: 'Paste a feed or site address', autocomplete: 'off', 'aria-label': 'Feed address' });
  const select = el('select', { id: 'add-kind', 'aria-label': 'What is this?' },
    KINDS.map((k) => el('option', { value: k }, KIND_LABELS[k])));
  select.value = 'blog';
  const checkBtn = el('button', { type: 'submit', class: 'primary' }, 'Check feed');
  const status = el('p', { class: 'status', role: 'status' });
  const result = el('div', { class: 'result' });
  const folderInput = el('input', { type: 'text', list: 'add-folders', placeholder: 'Folder (optional)', 'aria-label': 'Folder' });
  const folderList = el('datalist', { id: 'add-folders' });
  const subscribeBtn = el('button', { type: 'button', class: 'primary' }, 'Subscribe');
  const actions = el('div', { class: 'row', hidden: true }, folderInput, folderList, subscribeBtn);

  const form = el('form', { class: 'addform' },
    el('div', { class: 'row' }, input, checkBtn),
    el('label', { class: 'row kindrow' }, el('span', {}, 'What is this?'), select));
  root.append(form, status, result, actions);

  listFolders().then((fs) => fs.forEach((f) => folderList.append(el('option', { value: f }))));

  const show = () => {
    if (!fetched) return;
    renderHealth(result, fetched.all, select.value);
  };

  select.addEventListener('change', () => { kindTouched = true; show(); });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clear(result);
    actions.hidden = true;
    fetched = null;
    status.textContent = 'Checking…';
    checkBtn.disabled = true;
    try {
      const { feed, url } = await fetchFeed(input.value, { timeoutMs: 5000 });
      const all = assessAll(feed, Date.now());
      fetched = { feed, url, all };
      if (!kindTouched) select.value = guessKind(url, feed);
      status.textContent = feed.title ? `${feed.title} · ${feed.items.length} articles` : `${feed.items.length} articles`;
      show();
      actions.hidden = false;
    } catch (err) {
      status.textContent = err.message;
    } finally {
      checkBtn.disabled = false;
    }
  });

  subscribeBtn.addEventListener('click', async () => {
    if (!fetched) return;
    subscribeBtn.disabled = true;
    try {
      const { feed, url } = fetched;
      await addFeed({ url, title: feed.title, kind: select.value, folder: folderInput.value.trim(), siteUrl: feed.link });
      await saveArticles(url, feed.title, feed.items);
      await pushNow();
      status.textContent = `Subscribed to ${feed.title || url}.`;
      clear(result);
      actions.hidden = true;
      input.value = '';
      fetched = null;
      kindTouched = false;
      onSubscribed?.();
    } catch (err) {
      status.textContent = `Couldn't subscribe: ${err.message}`;
    } finally {
      subscribeBtn.disabled = false;
    }
  });

  return { focus: () => input.focus() };
}
