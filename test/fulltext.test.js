import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHtml, textContent, elements, decodeHtml } from '../extension/lib/html.js';
import { extractArticle } from '../extension/lib/readable.js';
import { fetchPage } from '../extension/lib/fetcher.js';
import { fakeSyncArea, makeDevice, as } from './helpers/fake-chrome.js';
import * as store from '../extension/lib/store.js';

// ---- the parser ------------------------------------------------------------------------------

test('html parser: void elements, implied </p> and </li>, raw text, unquoted attributes, entities', () => {
  const root = parseHtml(`<!doctype html><p class=intro>One<br>two<img src=a.png alt="x &amp; y"><p>Three
    <ul><li>a<li>b</ul><script>if (a < b) { "</p>" }</script><style>p{}</style>caf&eacute; &rsquo;</p><div>tail`);
  const ps = elements(root, (n) => n.tag === 'p');
  assert.equal(ps.length, 2, '<p> must close the open <p>');
  assert.equal(ps[0].attrs.class, 'intro');
  assert.equal(textContent(ps[0]), 'Onetwo');
  assert.equal(elements(root, (n) => n.tag === 'img')[0].attrs.alt, 'x & y');
  assert.deepEqual(elements(root, (n) => n.tag === 'li').map(textContent), ['a', 'b']);
  assert.ok(!textContent(root).includes('if (a < b)'), 'script text is not page text');
  assert.ok(textContent(root).includes('café ’'));
  assert.equal(textContent(elements(root, (n) => n.tag === 'div')[0]), 'tail');
  assert.equal(decodeHtml('&constructor; &hellip;'), '&constructor; …');
});

test('html parser survives junk: stray closers, unclosed comments, attributes with > in quotes', () => {
  const root = parseHtml('</div></span><p title="a > b">ok</p><!-- never closed <p>hidden');
  assert.equal(elements(root, (n) => n.tag === 'p')[0].attrs.title, 'a > b');
  assert.equal(textContent(root).trim(), 'ok');
});

// ---- the extractor ---------------------------------------------------------------------------

const para = (i) => `<p>Paragraph ${i} of the story, with enough words to read like a real article, commas, clauses, and a <a href="/linked/${i}">relative link</a> in the middle of it.</p>`;
const NEWS = `<!doctype html><html><head><title>Trains return to the valley | Daily Paper</title>
<meta property="og:title" content="Trains return to the valley"></head><body>
<header class="site-header"><nav><a href="/">Home</a><a href="/world">World</a><a href="/sport">Sport</a></nav></header>
<div class="cookie-banner">We use cookies. <button>Accept</button></div>
<main><article>
  <h1>Trains return to the valley</h1>
  <div class="share-bar"><a href="#">Share on Facebook</a><a href="#">Share on X</a></div>
  <figure><img data-src="/img/train.jpg" src="data:image/gif;base64,R0lGOD" alt="A train"><figcaption>The first train in 40 years.</figcaption></figure>
  ${[1, 2, 3].map(para).join('')}
  <div class="ad-slot"><p>Advertisement</p><img src="https://ads.example/b.gif" width="1" height="1"></div>
  ${[4, 5, 6].map(para).join('')}
  <aside class="related"><h2>Related stories</h2><ul><li><a href="/a">Buses</a></li><li><a href="/b">Trams</a></li></ul></aside>
  <div class="newsletter-signup"><p>Subscribe to our newsletter for daily updates and more stories.</p></div>
</article></main>
<section id="comments"><p>Great article! Totally agree, the trains are back, finally, after all these years.</p></section>
<footer>© Daily Paper. <a href="/privacy">Privacy</a></footer></body></html>`;

test('a news page: the article text comes through; navigation, ads, sharing, related, sign-ups and comments do not', () => {
  const r = extractArticle(NEWS, { baseUrl: 'https://paper.example/news/trains', excerpt: '<p>Trains return.</p>' });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.title, 'Trains return to the valley');
  for (let i = 1; i <= 6; i++) assert.ok(r.text.includes(`Paragraph ${i} of the story`), `paragraph ${i} missing`);
  for (const junk of ['Home', 'Sport', 'We use cookies', 'Share on Facebook', 'Advertisement', 'Related stories', 'Buses', 'Subscribe to our newsletter', 'Great article', 'Privacy']) {
    assert.ok(!r.text.includes(junk), `clutter came through: ${junk}`);
  }
  assert.ok(!r.text.startsWith('Trains return to the valley'), 'the page\'s own headline is dropped (the reader shows the title)');
  // also when the page's <title> adds the site name and there's no og:title
  const plain = NEWS.replace(/<meta property="og:title"[^>]*>/, '');
  const r2 = extractArticle(plain, { baseUrl: 'https://paper.example/x', title: 'Trains return to the valley' });
  assert.ok(r2.text.startsWith('The first train in 40 years.'), r2.text.slice(0, 60));
  const r3 = extractArticle(plain, { baseUrl: 'https://paper.example/x' });
  assert.ok(!r3.text.startsWith('Trains return to the valley'), 'title tag "Headline | Site" still matches the headline');
  assert.match(r.html, /<img src="https:\/\/paper\.example\/img\/train\.jpg" alt="A train">/, 'lazy-loaded image resolved to its real address');
  assert.match(r.html, /<figcaption>The first train in 40 years\.<\/figcaption>/);
  assert.match(r.html, /<a href="https:\/\/paper\.example\/linked\/1">relative link<\/a>/);
  assert.ok(!/<(script|style|nav|button|aside|iframe)/i.test(r.html));
});

test('a blog with no article markers: found by scoring paragraphs, loose text wrapped in paragraphs', () => {
  const page = `<html><body><div id="top"><a href="/">My blog</a> | <a href="/about">About</a> | <a href="/archive">Archive</a></div>
    <div id="wrap"><div class="content">${[1, 2, 3, 4].map(para).join('')}Some closing words written straight into the div, without a paragraph around them at all, as old blogs do.</div>
    <div class="links"><a href="/1">Older</a> <a href="/2">Newer</a> <a href="/3">Random</a></div></div></body></html>`;
  const r = extractArticle(page, { baseUrl: 'https://blog.example/post' });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.text.includes('Paragraph 4 of the story'));
  assert.match(r.html, /<p>Some closing words written straight into the div/);
  assert.ok(!r.text.includes('Archive') && !r.text.includes('Older'));
});

test('itemprop="articleBody" is preferred over a bigger block of other text', () => {
  const page = `<body><div class="teasers">${[10, 11, 12, 13, 14, 15].map(para).join('')}</div>
    <div itemprop="articleBody">${[1, 2, 3].map(para).join('')}</div></body>`;
  const r = extractArticle(page);
  assert.ok(r.text.includes('Paragraph 1 of') && !r.text.includes('Paragraph 10 of'));
});

test('a paywall says so in plain words', () => {
  const page = `<html><body><nav>Menu</nav><article><h1>Big scoop</h1><p>The first line of the story is free.</p>
    <div class="gate"><p>Subscribe to continue reading. Already a subscriber? Log in.</p></div></article></body></html>`;
  const r = extractArticle(page);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'The page asks you to subscribe or log in before it shows the article.');
});

test('a page with no article (a section front, or text drawn by scripts) says so in plain words', () => {
  const front = `<body><ul>${Array.from({ length: 30 }, (_, i) => `<li><a href="/s/${i}">Headline number ${i} on the front page</a></li>`).join('')}</ul></body>`;
  assert.match(extractArticle(front).reason, /^Couldn't find the article text on that page\.|doesn't have enough article text/);
  const app = '<html><body><div id="root"></div><script src="/app.js"></script></body></html>';
  assert.match(extractArticle(app).reason, /Couldn't find the article text on that page\. It may need a login, or build its text with scripts/);
  assert.match(extractArticle('').reason, /Couldn't find the article text/);
});

test('when the feed already has the whole article, it says so instead of showing the same text twice', () => {
  const page = `<article>${[1, 2, 3].map(para).join('')}</article>`;
  const r = extractArticle(page, { excerpt: [1, 2, 3].map(para).join('') });
  assert.equal(r.ok, true);
  assert.equal(r.same, true);
  assert.equal(r.reason, 'The feed already includes this article in full.');
});

test('a 600 KB page is extracted quickly', () => {
  const big = `<html><body><nav>${'<a href="/x">link</a>'.repeat(2000)}</nav><article>${Array.from({ length: 3700 }, (_, i) => para(i)).join('')}</article></body></html>`;
  assert.ok(big.length > 600000, `${big.length} bytes`);
  const t0 = performance.now();
  const r = extractArticle(big);
  const ms = performance.now() - t0;
  assert.equal(r.ok, true);
  assert.ok(ms < 1500, `took ${Math.round(ms)} ms`);
});

// ---- fetching the page -------------------------------------------------------------------------

const respond = (body, type = 'text/html; charset=utf-8', status = 200) => async (url) => ({ ok: status < 400, status, url, headers: { get: (h) => (h.toLowerCase() === 'content-type' ? type : null) }, text: async () => body });

test('fetching: HTML is accepted; PDFs, pictures and media are refused in plain words; HTTP and network failures explained', async () => {
  globalThis.fetch = respond(NEWS);
  assert.match((await fetchPage('https://paper.example/a')).text, /Trains return/);
  for (const [type, what] of [['application/pdf', 'a PDF'], ['image/jpeg', 'a picture'], ['video/mp4', 'audio or video'], ['application/zip', 'a file']]) {
    globalThis.fetch = respond('x', type);
    await assert.rejects(() => fetchPage('https://paper.example/f'), new RegExp(`That link goes to ${what}, not a web page`));
  }
  globalThis.fetch = respond('', 'text/html', 403);
  await assert.rejects(() => fetchPage('https://paper.example/a'), /^Error: The site refused to share this page \(it said 403\)/);
  globalThis.fetch = respond('', 'text/html', 404);
  await assert.rejects(() => fetchPage('https://paper.example/a'), /The article's page wasn't found \(the site said 404\)/);
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(() => fetchPage('https://paper.example/a'), /Couldn't reach that site/);
});

test('the full text is kept: readable offline afterwards, and search finds words that were only on the page', async () => {
  await as(makeDevice(fakeSyncArea()), async () => {
    const url = 'https://paper.example/feed';
    await store.addFeed({ url, title: 'Daily Paper', kind: 'news' });
    await store.saveArticles(url, 'Daily Paper', [{ id: 't1', title: 'Trains return', link: 'https://paper.example/news/trains', date: Date.now(), html: '<p>Trains return.</p>' }]);
    const [a] = await store.listArticles();
    assert.equal((await store.searchArticles('figcaption OR "first train"')).total, 0);
    const r = extractArticle(NEWS, { baseUrl: a.link, excerpt: '<p>Trains return.</p>' });
    assert.equal(await store.saveFullText(a.id, { html: r.html, from: a.link, title: r.title }), true);
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    const full = await store.getArticle(a.id);
    assert.match(full.full.html, /Paragraph 6 of the story/);
    assert.equal(full.html, '<p>Trains return.</p>', 'the feed\'s own version is kept too');
    assert.equal((await store.searchArticles('"first train in 40 years"')).total, 1);
    assert.equal(await store.saveFullText('nope', { html: '<p>x</p>' }), false);
  });
});

test('the reader: a labelled action, f as the shortcut, failures keep the excerpt and say why', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../extension/reader/reader.js', import.meta.url), 'utf8');
  assert.match(js, /const label = showFull \? "Show the feed's version" : page \? 'Show the full article' : 'Read full article';/);
  assert.match(js, /status\.textContent = `Couldn't get the full article\. \$\{why\} The feed's version is shown below\.`;/);
  assert.match(js, /if \(token !== openToken\) return; \/\/ the reader has moved to another article/);
  assert.match(js, /case 'f':/);
  assert.match(js, /refocus\(\); \/\/ a disabled button loses focus; give it back/);
  // the fetched page always goes through the sanitiser before it is shown
  assert.match(js, /if \(showFull\) body\.append\(sanitizeHtml\(page\.html, page\.from \|\| a\.link\)\);/);
});

test('a short post in a marked container beats a longer promo box (seen on kottke.org from GitHub\'s network)', () => {
  const page = `<body><div class="post"><h1>Behind the scenes</h1><div class="post-body"><p>A short post: a link to a video worth watching, and why.</p></div></div>
    <div id="comment-section"><p>${'A long comment with plenty of words in it, commas, and more. '.repeat(4)}</p></div>
    <div id="extras-container" class="grid-item"><p>This site is made possible by member support. Big thanks to everyone, really, truly, who helps keep it going; join today.</p><p>Members get an ad-free site, a weekly newsletter, and other perks, for a few dollars a month.</p></div></body>`;
  const short = extractArticle(page, { title: 'Behind the scenes' });
  assert.equal(short.ok, true, short.reason);
  assert.match(short.text, /^A short post: a link to a video/);
  assert.ok(!short.text.includes('member support'));
  // and when the feed already carried that text, it says so
  const same = extractArticle(page, { title: 'Behind the scenes', excerpt: '<p>A short post: a link to a video worth watching, and why.</p>' });
  assert.equal(same.same, true);
});

test('no markers: the block holding the feed\'s own opening words wins over a longer promo box', () => {
  const page = `<body><div class="wrap"><div class="entry"><p>Watch the 1986 animated film free this weekend; here is the trailer, and a note on why it matters to fans.</p><img src="/v.jpg"></div>
    <div class="extras"><p>This site is made possible by member support. Big thanks to everyone who helps keep it going, really.</p><p>Members get an ad-free site, a weekly newsletter, and other perks, for a few dollars a month.</p></div></div></body>`;
  const excerpt = '<p>Watch the 1986 animated film free this weekend; here is the trailer.</p>';
  const r = extractArticle(page, { excerpt, baseUrl: 'https://k.example/p' });
  assert.equal(r.ok, true, r.reason);
  assert.match(r.text, /^Watch the 1986 animated film free this weekend; here is the trailer, and a note/);
  assert.ok(!r.text.includes('member support'));
});

test('clutter seen on real pages: hidden screen-reader labels (BBC), bare short links (DW), author boxes (The Verge)', () => {
  const body = [1, 2, 3, 4].map(para).join('');
  const page = `<article><figure><img src="/a.jpg" alt="x"><span><span class="visually-hidden">Image source, </span>Press Association</span>
    <figcaption><span class="visually-hidden">Image caption, </span>A police officer at the scene.</figcaption></figure>
    <div class="share-url"><p>https://p.example/p/5Q3G9</p></div>
    <div class="duet--article--author-bio"><p>Victoria Song is a senior reporter and author of the Optimizer newsletter.</p></div>
    ${body}</article>`;
  const r = extractArticle(page, { baseUrl: 'https://n.example/x' });
  assert.equal(r.ok, true, r.reason);
  for (const junk of ['Image source,', 'Image caption,', 'https://p.example/p/5Q3G9', 'Victoria Song']) assert.ok(!r.text.includes(junk), `kept: ${junk}`);
  assert.ok(r.text.includes('A police officer at the scene.'), 'the caption itself stays');
  assert.ok(r.text.includes('Paragraph 4 of the story'));
  // a long post whose wrapper happens to be called "author-…" is not thrown away
  const wp = `<div class="author-post-wrap">${[1, 2, 3, 4, 5, 6, 7].map(para).join('')}</div>`;
  assert.ok(extractArticle(wp).text.includes('Paragraph 7 of the story'));
});

test('a byline or bio is recognised by its link to the writer\'s page, whatever its class names', () => {
  const page = `<article><div class="x7f lede-bottom"><div class="q1"><span><a href="https://n.example/authors/victoria-song">Victoria Song</a> is a senior reporter and author of the Optimizer newsletter.</span></div></div>
    ${[1, 2, 3, 4].map(para).join('')}
    <p>As <a href="/author/jane-doe">Jane Doe</a> wrote last year, ${'this paragraph is part of the story itself and is long, '.repeat(6)}so it stays.</p></article>`;
  const r = extractArticle(page, { baseUrl: 'https://n.example/x' });
  assert.ok(!r.text.includes('senior reporter'), r.text.slice(0, 80));
  assert.match(r.text, /^Paragraph 1 of the story/);
  assert.ok(r.text.includes('so it stays.'), 'a long paragraph that merely mentions a writer is kept');
});
