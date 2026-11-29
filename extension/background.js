import { ensureKey, pull } from './lib/syncer.js';
import { refreshAll } from './lib/refresh.js';

let pullTimer;
const schedulePull = () => {
  clearTimeout(pullTimer);
  pullTimer = setTimeout(() => pull().catch(() => {}), 1500);
};

chrome.runtime.onInstalled.addListener(async (details) => {
  // The key is made here, on this device, the first time the extension is installed.
  await ensureKey();
  chrome.alarms.create('refresh', { periodInMinutes: 60 });
  if (details.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('reader/reader.html') });
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('refresh', { periodInMinutes: 60 });
  schedulePull();
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'refresh') refreshAll().catch(() => {});
});

// Another device wrote to the sync store: decrypt and merge it.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && Object.keys(changes).some((k) => k.startsWith('fr.'))) schedulePull();
});

// Clicking a "feed is posting again" notification opens the reader.
chrome.notifications.onClicked.addListener((id) => {
  chrome.notifications.clear(id);
  chrome.tabs.create({ url: chrome.runtime.getURL('reader/reader.html') });
});
