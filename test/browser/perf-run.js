// Playwright routine (browser review only, not shipped): times the reader on whichever origin the page
// is on (https://fr.test = current code, https://base.test = baseline). Seeds 50 feeds x 300 articles first
// if that origin's database is empty. Every number is from the page's own clock.
async (page) => {
  const origin = page.url().split('/').slice(0, 3).join('/');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const m = { origin };
  const firstList = () => page.evaluate(() => new Promise((res) => {
    const t0 = Date.now();
    const t = () => (document.querySelector('#list [role=option]') ? res(Math.round(performance.now())) : Date.now() - t0 > 60000 ? res(-1) : setTimeout(t, 5));
    t();
  }));
  await page.goto(origin + '/extension/popup/popup.html');
  await page.addScriptTag({ path: '/projects/sandbox/test/browser/perf.js' });
  const have = await page.evaluate(async () => (await (await import('/extension/lib/store.js')).listFeeds()).length);
  if (!have) m.seedMs = await page.evaluate(() => window.__perfSeed({ feeds: 50, perFeed: 300 }));

  await page.addInitScript(() => {
    window.__loadLongTasks = [];
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__loadLongTasks.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch { /* none */ }
  });
  await page.goto(origin + '/extension/reader/reader.html');
  m.loadMs = await firstList();
  await page.waitForTimeout(1500);
  await page.reload();
  m.loadAgainMs = await firstList();
  await page.waitForTimeout(1500);
  m.loadLongTasksMs = await page.evaluate(() => window.__loadLongTasks); // includes the idle-time search warm-up
  await page.addScriptTag({ path: '/projects/sandbox/test/browser/perf.js' });
  m.articles = await page.evaluate(async () => Object.values(await (await import('/extension/lib/store.js')).unreadCounts()).reduce((a, b) => a + b, 0));
  m.rowsShown = await page.evaluate(() => document.querySelectorAll('#list [role=option]').length);

  const T = (fn) => page.evaluate(fn);
  const series = async (n, fn) => { const out = []; for (let i = 0; i < n; i++) { out.push(await T(fn)); await page.waitForTimeout(80); } return out; };
  const summary = (xs) => ({ medianMs: [...xs.map((x) => x.ms)].sort((a, b) => a - b)[Math.floor(xs.length / 2)], worstMs: Math.max(...xs.map((x) => x.ms)), worstFrozenMs: Math.max(...xs.map((x) => x.frozenMs)) });

  m.nextArticle_j = summary(await series(9, () => {
    const before = document.querySelector('#detail h2')?.innerText;
    return window.__perfTime(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true })), () => { const h = document.querySelector('#detail h2'); return !!h && h.innerText !== before; });
  }));
  m.markRead_m = summary(await series(5, () => {
    const li = document.querySelector('#list [aria-selected=true]');
    const was = li.classList.contains('read');
    return window.__perfTime(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true })), () => document.querySelector('#list [aria-selected=true]')?.classList.contains('read') !== was);
  }));
  // each measurement starts from a settled view: wait (no fixed sleeps) until the previous view is drawn
  const settle = (title) => page.evaluate((t) => new Promise((res) => {
    const ok = () => document.getElementById('title').innerText === t && document.querySelectorAll('#list [role=option]').length > 0;
    const go = () => (ok() ? setTimeout(res, 100) : setTimeout(go, 10));
    go();
  }), title);
  const clickNav = (label) => page.evaluate((l) => [...document.querySelectorAll('#nav button.item')].find((x) => x.innerText.split('\n')[0].trim() === l).click(), label);
  const viewTimes = [];
  for (let i = 0; i < 3; i++) {
    await clickNav('All articles'); await settle('All articles');
    viewTimes.push(await T(() => {
      const b = [...document.querySelectorAll('#nav button.item')].find((x) => x.innerText.startsWith('Feed number 7'));
      return window.__perfTime(() => b.click(), () => document.getElementById('title').innerText === 'Feed number 7' && !!document.querySelector('#list [role=option] .t')?.innerText.startsWith('Feed 7'));
    }));
  }
  m.openFeed = summary(viewTimes);
  const allTimes = [];
  for (let i = 0; i < 3; i++) {
    await clickNav('Unread'); await settle('Unread');
    allTimes.push(await T(() => {
      const b = document.querySelector('#nav button.item');
      return window.__perfTime(() => b.click(), () => document.getElementById('title').innerText === 'All articles' && document.querySelectorAll('#list [role=option]').length >= 500);
    }));
  }
  m.openAllArticles = summary(allTimes);
  // search: the first search reads the search text; later ones use it from memory. Includes the 150 ms typing pause.
  const search = (q, done) => T(new Function(`return window.__perfTime(() => { const s = document.getElementById('search'); s.value = ${JSON.stringify(q)}; s.dispatchEvent(new Event('input', { bubbles: true })); }, () => ${done});`));
  m.searchFirst = await search('solar', "/match/.test(document.getElementById('result-count').innerText)");
  await page.waitForTimeout(300);
  m.searchPhrase = await search('"story 299"', "/^50 saved/.test(document.getElementById('result-count').innerText)");
  m.searchPhraseResult = await page.evaluate(() => document.getElementById('result-count').innerText);
  await page.waitForTimeout(300);
  m.searchRare = await search('"feed 42 story 171"', "/^1 saved article matches/.test(document.getElementById('result-count').innerText)");
  m.searchRareResult = await page.evaluate(() => document.getElementById('result-count').innerText || document.getElementById('list').innerText.slice(0, 40));

  await page.goto(origin + '/extension/dashboard/dashboard.html');
  m.dashboardMs = await page.evaluate(() => new Promise((res) => { const t = () => (document.querySelectorAll('#rows tr').length >= 50 ? res(Math.round(performance.now())) : setTimeout(t, 5)); t(); }));
  m.errors = errors;
  return JSON.stringify(m, null, 1);
}
