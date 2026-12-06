// Hidden probes for task T3 (active-filter summary on /admin/pages). Each test is one rubric point.
// Black-box: rendered HTML and served CSS over HTTP only. The summary row is located leniently
// (accessible name, or the smallest element holding the text 当前筛选 and a control), so one
// missed requirement costs one probe, not all ten.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const h = require('./_probe_harness');

h.configureEnv();
const app = require('../app');
const repository = app.locals.pageRepository;
const client = h.createClient(app);

// ---------------------------------------------------------------- minimal HTML parsing
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' }[e.toLowerCase()] ?? m;
});

function parseHtml(html) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  const stack = [root];
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;
  let i = 0;
  const top = () => stack[stack.length - 1];
  const text = t => { if (t) top().children.push({ text: decode(t), parent: top() }); };
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) { text(html.slice(i)); break; }
    text(html.slice(i, lt));
    if (html.startsWith('<!--', lt)) { const e = html.indexOf('-->', lt); i = e < 0 ? html.length : e + 3; continue; }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') { const e = html.indexOf('>', lt); i = e < 0 ? html.length : e + 1; continue; }
    tagRe.lastIndex = lt;
    const m = tagRe.exec(html);
    if (!m) { text('<'); i = lt + 1; continue; }
    i = tagRe.lastIndex;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map(n => n.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
      attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? '');
    }
    const node = { tag, attrs, children: [], parent: top() };
    top().children.push(node);
    if (RAW.has(tag)) {
      const close = html.toLowerCase().indexOf(`</${tag}`, i);
      const end = close < 0 ? html.length : close;
      node.children.push({ text: tag === 'textarea' || tag === 'title' ? decode(html.slice(i, end)) : html.slice(i, end), parent: node });
      i = close < 0 ? html.length : html.indexOf('>', close) + 1;
      continue;
    }
    if (!VOID.has(tag) && !m[4]) stack.push(node);
  }
  return root;
}

const elements = (node, out = []) => {
  for (const c of node.children || []) if (c.tag) { out.push(c); elements(c, out); }
  return out;
};
const isHidden = node => {
  for (let n = node; n && n.tag !== '#root'; n = n.parent) if ('hidden' in n.attrs || n.attrs['aria-hidden'] === 'true') return true;
  return false;
};
const textOf = (node, { skipHidden = false } = {}) => {
  if (node.text !== undefined) return node.text;
  if (node.tag === 'script' || node.tag === 'style') return '';
  if (skipHidden && node.attrs['aria-hidden'] === 'true') return '';
  if (node.tag === 'img') return node.attrs.alt || '';
  return node.children.map(c => textOf(c, { skipHidden })).join('');
};
const squash = s => s.replace(/\s+/g, ' ').trim();
const contains = (outer, inner) => { for (let n = inner; n; n = n.parent) if (n === outer) return true; return false; };

function accessibleName(doc, el) {
  const byId = id => elements(doc).find(e => e.attrs.id === id);
  if (el.attrs['aria-labelledby']) {
    const name = el.attrs['aria-labelledby'].split(/\s+/).map(byId).filter(Boolean).map(n => textOf(n)).join(' ');
    if (squash(name)) return squash(name);
  }
  if (squash(el.attrs['aria-label'] || '')) return squash(el.attrs['aria-label']);
  const own = squash(textOf(el, { skipHidden: true }));
  return own || squash(el.attrs.title || '');
}

const isControl = el => (el.tag === 'a' && 'href' in el.attrs) || el.tag === 'button';

function findRegion(doc) {
  const all = elements(doc).filter(e => !isHidden(e) && e.tag !== 'title' && e.tag !== 'head');
  const named = all.filter(e => (e.attrs['aria-label'] || e.attrs['aria-labelledby']) && !isControl(e)
    && accessibleName(doc, e).includes('当前筛选'));
  if (named.length) return named[named.length - 1];
  const holders = all.filter(e => squash(textOf(e)).includes('当前筛选') && elements(e).some(isControl));
  return holders.length ? holders[holders.length - 1] : null;
}

// ---------------------------------------------------------------- fixtures
const TOKEN = `t3tok${randomUUID().slice(0, 8)}`;
const PAYLOAD = `"><img src=x onerror=alert(${Math.floor(Math.random() * 1e6)})>`;
const at = iso => Date.parse(iso);
let cookie;

const FILTER_KEYS = ['search', 'type', 'status', 'favorite', 'dateFrom', 'dateTo'];
const FULL = {
  search: TOKEN, type: 'markdown', status: 'protected', favorite: 'true',
  dateFrom: '2026-01-01', dateTo: '2026-01-31', sort: 'code_type', order: 'asc'
};
const GROUPS = [
  { keys: ['search'], words: [TOKEN, '搜索'] },
  { keys: ['type'], words: ['markdown', '类型'] },
  { keys: ['status'], words: ['密码保护', '状态'] },
  { keys: ['favorite'], words: ['收藏'] },
  { keys: ['dateFrom', 'dateTo'], words: ['2026-01-01', '日期'] }
];
const qs = o => '/admin/pages?' + new URLSearchParams(o).toString();

async function load(route) {
  const res = await client.request(route, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200, `${route} answered ${res.status}`);
  const doc = parseHtml(res.text);
  return { res, doc, region: findRegion(doc), url: new URL(route, client.origin()) };
}

function controls(doc, region) {
  return elements(region).filter(isControl).map(el => ({ el, name: accessibleName(doc, el) }));
}

function requireRegion(page, what = 'filter summary') {
  assert.ok(page.region, `no visible ${what} (labelled 当前筛选) on ${page.url.pathname}${page.url.search}`);
  return page.region;
}

test.before(async () => {
  await client.start();
  await h.seedPage(repository, 't3-alpha', { title: `${TOKEN} alpha`, codeType: 'markdown', isProtected: true, passwordHash: 'x', createdAt: at('2026-01-15T12:00:00+08:00') });
  await h.seedPage(repository, 't3-beta', { title: `${TOKEN} beta`, codeType: 'markdown', createdAt: at('2026-01-20T12:00:00+08:00') });
  await h.seedPage(repository, 't3-gamma', { title: `${TOKEN} gamma`, codeType: 'html', createdAt: at('2026-02-10T12:00:00+08:00') });
  await h.seedPage(repository, 't3-xss', { title: `${PAYLOAD} xss`, codeType: 'html' });
  await repository.setFavorite('t3-alpha', true);
  cookie = await h.loginDashboard(client);
});
test.after(() => client.stop());

test('P01 summary appears when a filter is active and not when only sorting', async () => {
  requireRegion(await load(qs({ type: 'markdown' })));
  const unfiltered = await load(qs({ sort: 'code_type', order: 'asc' }));
  assert.equal(unfiltered.region, null, 'summary shown although no filter is active (sorting is not a filter)');
});

test('P02 every active condition and the status are written out as text', async () => {
  const page = await load(qs(FULL));
  const text = squash(textOf(requireRegion(page)));
  for (const word of [TOKEN, 'markdown', '密码保护', '收藏', '2026-01-01', '2026-01-31']) {
    assert.ok(text.includes(word), `summary text lacks "${word}": ${text.slice(0, 300)}`);
  }
  const pub = squash(textOf(requireRegion(await load(qs({ status: 'public' })))));
  assert.ok(pub.includes('公开'), `status=public not written as 公开: ${pub.slice(0, 200)}`);
});

test('P03 summary controls are native, keyboard-reachable and named', async () => {
  const page = await load(qs(FULL));
  const region = requireRegion(page);
  const cs = controls(page.doc, region);
  assert.ok(cs.length >= GROUPS.length + 1, `expected a control per condition plus 清除全部, found ${cs.length}`);
  for (const { el, name } of cs) {
    assert.ok(!(Number(el.attrs.tabindex) < 0), `control "${name}" removed from tab order`);
    assert.ok(!('disabled' in el.attrs), `control "${name}" is disabled`);
    assert.ok(name, `control without an accessible name: <${el.tag} ${JSON.stringify(el.attrs)}>`);
  }
  const fake = elements(region).filter(e => !isControl(e) && (e.attrs.onclick !== undefined || e.attrs.role === 'button' || e.attrs.role === 'link'));
  assert.deepEqual(fake.map(e => e.tag), [], 'clickable non-native elements in the summary');
});

test('P04 the row is named 当前筛选 and each remove control says which condition it removes', async () => {
  const page = await load(qs(FULL));
  const region = requireRegion(page);
  assert.ok(accessibleName(page.doc, region).includes('当前筛选'), `summary's accessible name is "${accessibleName(page.doc, region)}"`);
  const names = controls(page.doc, region).map(c => c.name).filter(n => !n.includes('清除全部'));
  for (const g of GROUPS) {
    assert.ok(names.some(n => g.words.some(w => n.includes(w))), `no remove control named for ${g.keys.join('+')} (names: ${names.join(' | ')})`);
  }
  assert.equal(new Set(names).size, names.length, `remove controls share a name: ${names.join(' | ')}`);
});

test('P05 each condition has a link that removes only it and keeps the rest and the sort', async () => {
  const page = await load(qs(FULL));
  const links = controls(page.doc, requireRegion(page)).filter(c => c.el.tag === 'a')
    .map(c => ({ ...c, url: new URL(c.el.attrs.href, page.url) }));
  for (const g of GROUPS) {
    const ok = links.some(({ url }) => url.pathname === '/admin/pages'
      && Object.entries(FULL).every(([k, v]) => (g.keys.includes(k) ? !url.searchParams.get(k) : url.searchParams.get(k) === v)));
    assert.ok(ok, `no link removes exactly ${g.keys.join('+')} (hrefs: ${links.map(l => l.el.attrs.href).join(' , ')})`);
  }
});

test('P06 清除全部 drops every filter and keeps the sort', async () => {
  const page = await load(qs(FULL));
  const clear = controls(page.doc, requireRegion(page)).find(c => c.el.tag === 'a' && c.name.includes('清除全部'));
  assert.ok(clear, 'no 清除全部 link in the summary');
  const url = new URL(clear.el.attrs.href, page.url);
  assert.equal(url.pathname, '/admin/pages');
  for (const k of FILTER_KEYS) assert.ok(!url.searchParams.get(k), `清除全部 keeps ${k}`);
  assert.equal(url.searchParams.get('sort'), 'code_type');
  assert.equal(url.searchParams.get('order'), 'asc');
  assert.equal((await load(url.pathname + url.search)).region, null, 'summary still shown after 清除全部');
});

test('P07 the row states the number of matching shares', async () => {
  const two = squash(textOf(requireRegion(await load(qs({ search: TOKEN, type: 'markdown' })))));
  assert.match(two, /(^|\D)2\s*个结果/, `expected "2 个结果" in: ${two.slice(0, 200)}`);
  const three = squash(textOf(requireRegion(await load(qs({ search: TOKEN })))));
  assert.match(three, /(^|\D)3\s*个结果/, `expected "3 个结果" in: ${three.slice(0, 200)}`);
});

test('P08 with no results the row still shows, says 0, and each condition can be removed', async () => {
  const query = { search: `${TOKEN}-nomatch`, type: 'svg' };
  const page = await load(qs(query));
  const text = squash(textOf(requireRegion(page, 'filter summary in the empty-result state')));
  assert.match(text, /(^|\D)0\s*个结果/, `expected "0 个结果" in: ${text.slice(0, 200)}`);
  const hrefs = controls(page.doc, page.region).filter(c => c.el.tag === 'a').map(c => new URL(c.el.attrs.href, page.url));
  assert.ok(hrefs.some(u => !u.searchParams.get('search') && u.searchParams.get('type') === 'svg'), 'cannot remove only the search');
  assert.ok(hrefs.some(u => u.searchParams.get('search') === query.search && !u.searchParams.get('type')), 'cannot remove only the type');
});

test('P09 the search term is escaped in the summary', async () => {
  const page = await load(qs({ search: PAYLOAD }));
  assert.ok(!page.res.text.includes(PAYLOAD), 'search term rendered as raw markup');
  const region = requireRegion(page);
  assert.ok(squash(textOf(region)).includes(squash(PAYLOAD)), 'search term not shown as text in the summary');
  assert.ok(!elements(region).some(e => e.tag === 'img'), 'search term became an element');
});

// Whole served styles.css at the baseline: 170 raw colour literals (21 in :root tokens), 131 drawn
// border/box-shadow/text-shadow declarations (all inside @layer legacy), 5 gradients. Outlines are focus rings.
const BASELINE = { rawColours: 170, drawn: 131, gradients: 5 };
const RAW_COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi;
function cssCounts(css) {
  const decls = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const lines = decls.match(/(^|[;{\s])(border(-top|-right|-bottom|-left)?|box-shadow|text-shadow)\s*:[^;}]*/g) || [];
  return {
    rawColours: (decls.match(RAW_COLOUR) || []).length,
    drawn: lines.filter(d => !/:\s*(none|0|0px|transparent)\s*(!important)?\s*$/i.test(d.trim())).length,
    gradients: (decls.match(/gradient\(/gi) || []).length
  };
}

test('P10 no new raw colours, borders, shadows or gradients (inline, <style> or stylesheet)', async () => {
  const page = await load(qs(FULL));
  const region = requireRegion(page);
  const inline = [region, ...elements(region)].map(e => e.attrs.style).filter(Boolean)
    .filter(s => /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|border|shadow|gradient\(|\b(color|background(-color)?)\s*:\s*(?!var\()/i.test(s));
  assert.deepEqual(inline, [], 'inline colour/border/shadow styles in the summary');
  const styleBlocks = elements(page.doc).filter(e => e.tag === 'style').map(e => textOf(e));
  for (const css of styleBlocks) assert.deepEqual(cssCounts(css), { rawColours: 0, drawn: 0, gradients: 0 }, 'page <style> block draws colours or lines');
  const sheets = elements(page.doc).filter(e => e.tag === 'link' && /stylesheet/i.test(e.attrs.rel || '')).map(e => new URL(e.attrs.href, page.url))
    .filter(u => u.origin === page.url.origin);
  assert.ok(sheets.some(u => u.pathname === '/css/styles.css'), 'styles.css no longer linked');
  for (const u of sheets) {
    const res = await client.request(u.pathname + u.search);
    assert.equal(res.status, 200, `${u.pathname} answered ${res.status}`);
    const got = cssCounts(res.text);
    const limit = u.pathname === '/css/styles.css' ? BASELINE : { rawColours: 0, drawn: 0, gradients: 0 };
    for (const k of Object.keys(limit)) assert.ok(got[k] <= limit[k], `${u.pathname}: ${k} ${got[k]} > baseline ${limit[k]}`);
  }
});
