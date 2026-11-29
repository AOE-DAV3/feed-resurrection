import { mountAddForm } from '../lib/addflow.js';
import { mountThemePicker } from '../lib/theme.js';

const form = mountAddForm(document.getElementById('add'));
form.focus();

document.getElementById('open').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('reader/reader.html') });
  window.close();
});

document.getElementById('health').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('dashboard/dashboard.html') });
  window.close();
});

mountThemePicker(document.getElementById('theme'));
