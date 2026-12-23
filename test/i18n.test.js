const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.AUTH_ENABLED = 'true';
process.env.AUTH_PASSWORD = 'i18n-home-access';
process.env.ADMIN_DASHBOARD_PASSWORD = 'i18n-admin-access';
process.env.SESSION_SECRET = 'i18n-session-secret';
process.env.SHARE_API_KEY = 'i18n-share-key';

const app = require('../app');
const { createTranslator } = require('../public/js/i18n');
const clientMessages = require('../public/js/messages-en');
const serverMessages = require('../locales/en');
const { encryptSecret, hashSecret } = require('../utils/security');

const ROOT = path.join(__dirname, '..');
const HAN = /\p{Script=Han}/u;
let baseUrl;
let server;
let homeCookie;
let adminCookie;

function request(route, { method = 'GET', headers = {}, body = '' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(route, baseUrl), {
      method,
      headers: { ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...headers }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function login(route, password) {
  const response = await request(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `password=${encodeURIComponent(password)}`
  });
  assert.equal(response.status, 302);
  return response.headers['set-cookie'].map((value) => value.split(';')[0]).join('; ');
}

test.before(async () => {
  const base = {
    htmlContent: '<h1>Hello</h1>', createdAt: Date.now(), passwordHash: null, encryptedPassword: null,
    isProtected: false, codeType: 'html', title: 'Hello', description: null, expiresAt: null, markdownTheme: null
  };
  const pages = app.locals.pageRepository;
  await pages.create({ ...base, id: 'i18n-html' });
  await pages.create({ ...base, id: 'i18n-markdown', codeType: 'markdown', htmlContent: '# Hi', markdownTheme: 'github' });
  await pages.create({ ...base, id: 'i18n-mermaid', codeType: 'mermaid', htmlContent: 'graph TD\n  A --> B' });
  await pages.create({
    ...base, id: 'i18n-locked', isProtected: true,
    passwordHash: await hashSecret('Share9!?'), encryptedPassword: encryptSecret('Share9!?')
  });
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      resolve();
    });
  });
  homeCookie = await login('/login', 'i18n-home-access');
  adminCookie = await login('/admin/login', 'i18n-admin-access');
});

test.after(() => server.close());

const langOf = (html) => html.match(/<html lang="([^"]+)"/)?.[1];

test('the chosen language wins, then the browser, then Chinese', async () => {
  const cases = [
    [{}, 'zh-CN'],
    [{ 'Accept-Language': '*' }, 'zh-CN'],
    [{ 'Accept-Language': 'zh-TW,en;q=0.5' }, 'zh-CN'],
    [{ 'Accept-Language': 'en-US,en;q=0.9,zh;q=0.8' }, 'en'],
    [{ 'Accept-Language': 'fr-FR' }, 'en'],
    [{ 'Accept-Language': 'en-US', Cookie: 'lang=zh-CN' }, 'zh-CN'],
    [{ 'Accept-Language': 'zh-CN', Cookie: 'lang=en' }, 'en'],
    [{ 'Accept-Language': 'zh-CN', Cookie: 'lang=__proto__' }, 'zh-CN']
  ];

  for (const [headers, expected] of cases) {
    const page = await request('/login', { headers });
    assert.equal(langOf(page.text), expected, JSON.stringify(headers));
    assert.match(page.text, new RegExp(`<option value="${expected}"[^>]* selected>`));
    assert.match(page.headers.vary, /Accept-Language.*Cookie/);
    assert.equal(/src="\/js\/messages-en\.js"/.test(page.text), expected === 'en');
  }
});

test('English pages contain no Chinese interface text', async () => {
  const routes = [
    ['/login'], ['/admin/login'], ['/no-such-page'], ['/view/i18n-locked'], ['/view/i18n-missing'], ['/', homeCookie],
    ...['pages', 'pages?search=zzz', 'pages?sort=is_protected&order=desc', 'stats', 'apis', 'audit', 'pages/i18n-markdown', 'pages/i18n-locked']
      .map((route) => [`/admin/${route}`, adminCookie])
  ];

  for (const [route, cookie] of routes) {
    const page = await request(route, { headers: { Cookie: `lang=en; ${cookie || ''}` } });
    assert.ok([200, 404].includes(page.status), `${route}: ${page.status}`);
    const visible = page.text
      .replace(/<option value="zh-CN"[^>]*>中文<\/option>/, '')
      .split('\n')
      .filter((line) => HAN.test(line));
    assert.deepEqual(visible, [], route);
  }

  const mermaid = await request('/view/i18n-mermaid', { headers: { Cookie: 'lang=en' } });
  assert.match(mermaid.text, /toggleCode\(\)&quot;&gt;Show\/hide code&lt;/);
});

test('page APIs translate their error text and the public API does not', async () => {
  const headers = { 'Content-Type': 'application/json', 'Accept-Language': 'en' };
  const csrf = (await request('/', { headers: { Cookie: homeCookie } })).text.match(/name="csrf-token" content="([^"]+)"/)[1];
  const create = (extra) => request('/api/pages/create', {
    method: 'POST', headers: { ...headers, Cookie: homeCookie, 'X-CSRF-Token': csrf, ...extra }, body: '{"htmlContent":""}'
  });

  assert.equal(JSON.parse((await create()).text).error, serverMessages['请提供内容']);
  assert.equal(JSON.parse((await create({ 'Accept-Language': 'zh-CN' })).text).error, '请提供内容');

  const publicApi = await request('/api/v1/share', {
    method: 'POST', headers: { ...headers, 'X-API-Key': 'i18n-share-key' }, body: '{"htmlContent":""}'
  });
  assert.equal(publicApi.status, 400);
  assert.equal(JSON.parse(publicApi.text).error, '请提供内容');
});

test('translator fills placeholders once and picks singular or plural', () => {
  const t = createTranslator({ '共 {count} 项': { one: '{count} item', other: '{count} items' }, '你好 {name}': 'Hi {name}' });
  assert.equal(t('共 {count} 项', { count: 1 }), '1 item');
  assert.equal(t('共 {count} 项', { count: 0 }), '0 items');
  assert.equal(t('你好 {name}', { name: '{count} $& <b>' }), 'Hi {count} $& <b>');
  assert.equal(t('没有收录 {name}', { name: 'x' }), '没有收录 x');
  assert.equal(t('constructor'), 'constructor');
});

// ----- 字典与代码对齐 -----
function sources(dir, ext) {
  return fs.readdirSync(path.join(ROOT, dir), { recursive: true })
    .filter((file) => file.endsWith(ext) && !/vendor|i18n\.js$|messages-en\.js$/.test(file))
    .map((file) => path.join(dir, file));
}

// 去掉注释和只写日志的行，剩下的中文字符串都是给人看的
function code(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8')
    .replace(/<%#[\s\S]*?%>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*)|console\.|debugLog/.test(line))
    .map((line) => line.replace(/;\s*\/\/.*$/, ';'))
    .join('\n');
}

const LITERAL = /'((?:[^'\\\n]|\\.)*)'/g;
const unescape = (raw) => raw.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
const strings = (files) => new Set(files.flatMap((file) =>
  [...code(file).matchAll(LITERAL)].map((match) => unescape(match[1])).filter((text) => HAN.test(text) || text === '、')));

const clientStrings = strings(sources('public/js', '.js'));
const serverStrings = strings([
  'app.js', ...sources('views', '.ejs'), ...['routes', 'middleware', 'services', 'utils'].flatMap((dir) => sources(dir, '.js'))
]);
serverStrings.delete('中文'); // 语言下拉框里各语言写自己的名字

test('every interface string has an English translation and none are stale', () => {
  const client = Object.keys(clientMessages);
  const serverOnly = Object.keys(serverMessages);
  assert.deepEqual([...clientStrings].filter((key) => !(key in clientMessages)), [], 'Add these to public/js/messages-en.js');
  assert.deepEqual([...serverStrings].filter((key) => !(key in clientMessages) && !(key in serverMessages)), [], 'Add these to locales/en.js');
  assert.deepEqual(client.filter((key) => !clientStrings.has(key)), [], 'Unused in public/js: remove, or move to locales/en.js');
  assert.deepEqual(serverOnly.filter((key) => !serverStrings.has(key)), [], 'Unused: remove from locales/en.js');
  assert.deepEqual(serverOnly.filter((key) => key in clientMessages), [], 'Keep each translation in one dictionary');
});

test('translations keep the placeholders and markup of the source', () => {
  const shape = (text) => [...text.matchAll(/\{\w+\}|<\/?[a-z][^>]*>/g)].map((match) => match[0]).sort();
  for (const [key, value] of Object.entries({ ...clientMessages, ...serverMessages })) {
    for (const message of typeof value === 'string' ? [value] : [value.one, value.other]) {
      assert.ok(message, key);
      assert.doesNotMatch(message, HAN, key);
      assert.deepEqual([...new Set(shape(message))], [...new Set(shape(key))], key);
    }
  }
});

test('browser scripts and templates pass every Chinese string through t()', () => {
  const offenders = [];
  for (const file of sources('public/js', '.js')) {
    code(file).split('\n').forEach((line) => {
      const rest = line.replace(/\bt\((?:\w+ \? '[^']*' : )?'(?:[^'\\]|\\.)*'/g, '');
      if (HAN.test(rest)) offenders.push(`${file}: ${line.trim()}`);
    });
  }
  for (const file of sources('views', '.ejs')) {
    const markup = code(file).replace(/<%[\s\S]*?%>/g, '');
    if (HAN.test(markup)) offenders.push(`${file}: ${markup.split('\n').find((line) => HAN.test(line)).trim()}`);
  }
  assert.deepEqual(offenders, []);
});
