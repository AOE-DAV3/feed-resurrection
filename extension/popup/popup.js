import { mountAddForm } from '../lib/addflow.js';

const form = mountAddForm(document.getElementById('add'));
form.focus();

document.getElementById('open').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('reader/reader.html') });
  window.close();
});
