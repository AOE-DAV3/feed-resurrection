// Browser-review helper, not shipped. Seeds a large library and times what a user does, in the page.
//   await __perfSeed({ feeds, perFeed })      -> ms taken
//   await __perfTime(label, action, isDone)   -> ms from action until isDone() is true (checked every frame)
window.__perfSeed = async function perfSeed({ feeds = 50, perFeed = 300 } = {}) {
  const s = await import('/extension/lib/store.js');
  const t0 = performance.now();
  const now = Date.now();
  const para = (i) => `<p>Paragraph ${i} of a typical article body with <a href="https://example.com/${i}">a link</a>, some <b>bold</b> text and enough words to look like real writing about solar panels, elections, trains and weather.</p>`;
  for (let f = 0; f < feeds; f++) {
    const url = `https://feed${f}.example/rss`;
    await s.addFeed({ url, title: `Feed number ${f}`, kind: f % 3 ? 'blog' : 'news', folder: f % 5 === 0 ? 'Morning' : '' });
    const items = [];
    for (let i = 0; i < perFeed; i++) items.push({ id: `f${f}-${i}`, title: `Feed ${f} story ${i}`, link: `https://feed${f}.example/${i}`, date: now - (i * 3 + f) * 3600000, html: Array.from({ length: 12 }, (_, k) => para(k)).join('') });
    await s.saveArticles(url, `Feed number ${f}`, items);
    await s.updateFeed(url, { lastFetched: now });
  }
  return Math.round(performance.now() - t0);
};

// Times an action without relying on animation frames (which browsers slow down in background tabs).
// "done" is checked on every DOM change; freezing is read from the Long Tasks API: any stretch over
// 50 ms in which the page could not respond. frozenMs is the longest such stretch (0 = none over 50 ms).
window.__perfTime = function perfTime(action, isDone, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const tasks = [];
    let po = null;
    try {
      po = new PerformanceObserver((list) => { for (const e of list.getEntries()) tasks.push(e.duration); });
      po.observe({ type: 'longtask' });
    } catch { /* no Long Tasks API */ }
    const t0 = performance.now();
    let finished = false;
    const finish = (timeout) => {
      if (finished) return;
      finished = true;
      const ms = Math.round(performance.now() - t0);
      mo.disconnect();
      clearInterval(iv);
      setTimeout(() => { // let the last long task be reported
        po?.disconnect();
        resolve({ ms: timeout ? -1 : ms, frozenMs: Math.round(Math.max(0, ...tasks)), longTasks: tasks.length, ...(timeout ? { timeout: true } : {}) });
      }, 60);
    };
    const check = () => { if (!finished && isDone()) finish(false); };
    const mo = new MutationObserver(check);
    mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    const iv = setInterval(() => { check(); if (performance.now() - t0 > timeoutMs) finish(true); }, 16);
    Promise.resolve().then(action).then(check);
  });
};
