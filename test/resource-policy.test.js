const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.AUTH_ENABLED = 'true';
process.env.AUTH_PASSWORD = 'resource-home-access';
process.env.ADMIN_DASHBOARD_PASSWORD = 'resource-admin-access';
process.env.SESSION_SECRET = 'resource-policy-session-secret';

const app = require('../app');
const { FAVICON_VERSION } = require('../utils/faviconVersion');
const { encryptSecret, hashSecret } = require('../utils/security');

let server;
let baseUrl;
let homeCookie;
let dashboardCookie;

function request(route, options = {}) {
  return new Promise((resolve, reject) => {
    const body = options.body || '';
    const req = http.request(new URL(route, baseUrl), {
      method: options.method || 'GET',
      headers: {
        ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
        ...(options.headers || {})
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
        text: Buffer.concat(chunks).toString('utf8')
      }));
    });

    req.on('error', reject);
    req.end(body);
  });
}

async function login(route, password, cookieName) {
  const response = await request(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `password=${encodeURIComponent(password)}`
  });

  assert.equal(response.status, 302);
  return response.headers['set-cookie']
    .find((value) => value.startsWith(`${cookieName}=`))
    .split(';')[0];
}

test.before(async () => {
  const password = 'Share9!?';

  await app.locals.pageRepository.create({
    id: 'resource-protected',
    htmlContent: '<h1>Protected resource test</h1>',
    createdAt: Date.now(),
    passwordHash: await hashSecret(password),
    encryptedPassword: encryptSecret(password),
    isProtected: true,
    codeType: 'html',
    title: 'Protected resource test',
    description: null,
    expiresAt: null,
    markdownTheme: null
  });
  await app.locals.pageRepository.create({
    id: 'resource-public',
    htmlContent: '<script>window.resourcePolicyExecuted = true</script>',
    createdAt: Date.now(),
    passwordHash: null,
    encryptedPassword: null,
    isProtected: false,
    codeType: 'html',
    title: 'Public resource test',
    description: null,
    expiresAt: null,
    markdownTheme: null
  });

  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      resolve();
    });
  });

  homeCookie = await login('/login', 'resource-home-access', 'admin_session');
  dashboardCookie = await login('/admin/login', 'resource-admin-access', 'dashboard_admin_session');
});

test.after(() => {
  server.close();
});

function assertNoHighlightAssets(html) {
  assert.doesNotMatch(html, /highlight\.js/i);
  assert.doesNotMatch(html, /syntax-highlight\.js/i);
}

function assertNoInlineExecutableScript(html) {
  assert.doesNotMatch(
    html,
    /<script(?![^>]*\bsrc=)(?![^>]*\btype=["']application\/json["'])[^>]*>/i
  );
}

function assertHasUmamiTracker(html) {
  assert.match(
    html,
    /<script defer src="https:\/\/umami\.namooca\.com\/script\.js" data-website-id="c5b79d49-f1e7-46c1-87c7-b2965383c820"><\/script>/
  );
}

function assertSocialImageMetadata(html, expectedUrl) {
  const imageUrls = Array.from(
    html.matchAll(/<meta property="og:image" content="([^"]+)">/g),
    (match) => match[1]
  );

  assert.deepEqual(imageUrls, [expectedUrl]);
  assert.match(html, /<meta property="og:image:type" content="image\/png">/);
  assert.match(html, /<meta property="og:image:width" content="512">/);
  assert.match(html, /<meta property="og:image:height" content="512">/);
  assert.match(html, /<meta property="og:image:alt" content="QuickShare Site Identity Icon">/);
}

test('homepage and public Share expose one absolute content-versioned social image', async () => {
  const imageBytes = fs.readFileSync(path.join(__dirname, '../public/icon/web/icon-512.png'));
  const imageHash = crypto.createHash('sha256').update(imageBytes).digest('hex');
  const expectedUrl = `${baseUrl}/icon/web/icon-512.png?v=${imageHash.slice(0, 12)}`;
  const [homepage, sharePage] = await Promise.all([
    request('/', { headers: { Cookie: homeCookie } }),
    request('/view/resource-public')
  ]);

  assert.equal(homepage.status, 200);
  assert.equal(sharePage.status, 200);
  assert.equal(imageHash, '60b7b9542bb42100e4a090b0da98a2d7724ced25b6026bee20f14112bb51167a');
  assertSocialImageMetadata(homepage.text, expectedUrl);
  assertSocialImageMetadata(sharePage.text, expectedUrl);
});

test('trusted pages and share viewers link one content-versioned favicon set', async () => {
  assert.match(FAVICON_VERSION, /^[0-9a-f]{12}$/);
  const expectedLinks = [
    `<link rel="icon" href="/icon/web/favicon.ico?v=${FAVICON_VERSION}" sizes="any">`,
    `<link rel="apple-touch-icon" href="/icon/web/apple-touch-icon.png?v=${FAVICON_VERSION}">`,
    `<link rel="icon" type="image/png" sizes="192x192" href="/icon/web/icon-192.png?v=${FAVICON_VERSION}">`,
    `<link rel="icon" type="image/png" sizes="512x512" href="/icon/web/icon-512.png?v=${FAVICON_VERSION}">`
  ];
  const [homepage, sharePage] = await Promise.all([
    request('/', { headers: { Cookie: homeCookie } }),
    request('/view/resource-public')
  ]);

  assert.equal(homepage.status, 200);
  assert.equal(sharePage.status, 200);

  for (const response of [homepage, sharePage]) {
    for (const link of expectedLinks) {
      assert.ok(response.text.includes(link), link);
    }
  }
});

test('each trusted route loads only the scripts it uses', async () => {
  const [homepage, loginPage, passwordPage, errorPage, statsPage, auditPage, apiPage] = await Promise.all([
    request('/', { headers: { Cookie: homeCookie } }),
    request('/login'),
    request('/view/resource-protected'),
    request('/view/resource-missing'),
    request('/admin/stats', { headers: { Cookie: dashboardCookie } }),
    request('/admin/audit', { headers: { Cookie: dashboardCookie } }),
    request('/admin/apis', { headers: { Cookie: dashboardCookie } })
  ]);

  assert.equal(homepage.status, 200);
  assert.match(homepage.text, /src="\/js\/main\.js"/);
  assertNoHighlightAssets(homepage.text);

  for (const response of [loginPage, passwordPage, errorPage, statsPage, auditPage]) {
    assert.doesNotMatch(response.text, /src="\/js\/main\.js"/);
    assertNoHighlightAssets(response.text);
  }

  assert.match(loginPage.text, /src="\/js\/login\.js"/);
  assert.match(passwordPage.text, /src="\/js\/password\.js"/);
  assertNoInlineExecutableScript(loginPage.text);
  assertNoInlineExecutableScript(passwordPage.text);

  assert.equal(apiPage.status, 200);
  assert.doesNotMatch(apiPage.text, /src="\/js\/main\.js"/);
  assertNoHighlightAssets(apiPage.text);

  assert.match(statsPage.text, /src="\/js\/admin-settings\.js"/);
  for (const response of [homepage, loginPage, passwordPage, errorPage, auditPage, apiPage]) {
    assert.doesNotMatch(response.text, /src="\/js\/admin-settings\.js"/);
  }
  assertNoInlineExecutableScript(statsPage.text);

  for (const response of [homepage, loginPage, passwordPage, errorPage, statsPage, auditPage, apiPage]) {
    // 同步加载且在样式表之前，深浅色在首次绘制前就定好
    assert.match(response.text, /<head>[\s\S]*<script src="\/js\/preferences\.js"><\/script>[\s\S]*rel="stylesheet"[\s\S]*<\/head>/);
    assert.equal(response.text.match(/data-preference="theme"/g)?.length, 1);
    assert.doesNotMatch(response.text, /font-awesome|fonts\.googleapis/);
    assertHasUmamiTracker(response.text);
  }
});

test('Umami tracks real share pages but not generated previews', async () => {
  const homepage = await request('/', { headers: { Cookie: homeCookie } });
  const csrfToken = homepage.text.match(/<meta name="csrf-token" content="([^"]+)">/)?.[1];

  assert.ok(csrfToken);

  const [sharePage, preview] = await Promise.all([
    request('/view/resource-public'),
    request('/api/pages/preview', {
      method: 'POST',
      headers: {
        Cookie: homeCookie,
        Origin: baseUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken
      },
      body: JSON.stringify({ htmlContent: '<h1>Preview</h1>', codeType: 'html' })
    })
  ]);

  assert.equal(sharePage.status, 200);
  assertHasUmamiTracker(sharePage.text);

  assert.equal(preview.status, 200);
  assert.doesNotMatch(preview.text, /umami\.namooca\.com/);
});

test('extracted login and password scripts preserve their interactions', async () => {
  const [loginScript, passwordScript] = await Promise.all([
    request('/js/login.js'),
    request('/js/password.js')
  ]);

  assert.equal(loginScript.status, 200);
  assert.match(loginScript.text, /toggleButton\.addEventListener\('click'/);
  assert.match(loginScript.text, /setAttribute\('aria-label'/);

  assert.equal(passwordScript.status, 200);
  assert.match(passwordScript.text, /form\.addEventListener\('submit'/);
  assert.match(passwordScript.text, /fetch\('\/view\/'/);
  assert.match(passwordScript.text, /setAttribute\('aria-busy'/);
});

test('static assets and the conventional favicon use bounded revalidation caching', async () => {
  const [script, favicon] = await Promise.all([
    request('/js/main.js'),
    request('/favicon.ico')
  ]);

  for (const response of [script, favicon]) {
    assert.equal(response.status, 200);
    assert.match(response.headers['cache-control'] || '', /\bpublic\b/);
    assert.match(response.headers['cache-control'] || '', /\bmax-age=300\b/);
    assert.match(response.headers['cache-control'] || '', /\bmust-revalidate\b/);
    assert.doesNotMatch(response.headers['cache-control'] || '', /\bimmutable\b/);
    assert.ok(response.headers.etag);
  }

  assert.match(favicon.headers['content-type'] || '', /^image\/(?:x-icon|vnd\.microsoft\.icon)/);
  assert.ok(favicon.body.length > 0);

  const revalidated = await request('/js/main.js', {
    headers: { 'If-None-Match': script.headers.etag }
  });
  const head = await request('/favicon.ico', { method: 'HEAD' });

  assert.equal(revalidated.status, 304);
  assert.equal(revalidated.body.length, 0);
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal(head.headers.etag, favicon.headers.etag);
});

test('Vercel applies the same bounded cache policy to platform-served assets', () => {
  const vercelConfig = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8')
  );
  const expectedSources = ['/css/(.*)', '/js/(.*)', '/icon/(.*)', '/favicon.ico'];

  for (const source of expectedSources) {
    const rule = vercelConfig.headers?.find((candidate) => candidate.source === source);
    const cacheControl = rule?.headers?.find((header) => (
      header.key.toLowerCase() === 'cache-control'
    ));

    assert.equal(cacheControl?.value, 'public, max-age=300, must-revalidate', source);
  }
});

test('enforced CSP protects trusted UI without constraining share content or preview', async () => {
  const [loginPage, adminPage, passwordPage, homepage, sharePage] = await Promise.all([
    request('/login'),
    request('/admin/stats', { headers: { Cookie: dashboardCookie } }),
    request('/view/resource-protected'),
    request('/', { headers: { Cookie: homeCookie } }),
    request('/view/resource-public')
  ]);

  for (const response of [loginPage, adminPage]) {
    const policy = response.headers['content-security-policy'] || '';
    assert.match(policy, /default-src 'self'/);
    assert.match(policy, /object-src 'none'/);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.match(policy, /script-src 'self' https:\/\/umami\.namooca\.com(?:;|$)/);
    assert.match(policy, /connect-src 'self' https:\/\/umami\.namooca\.com(?:;|$)/);
    assert.match(policy, /script-src-attr 'none'/);
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/);
  }

  const passwordPolicy = passwordPage.headers['content-security-policy'] || '';
  assert.match(passwordPolicy, /script-src 'self' https:\/\/umami\.namooca\.com(?:;|$)/);
  assert.doesNotMatch(passwordPolicy, /frame-ancestors/);
  assert.equal(homepage.headers['content-security-policy'], undefined);
  assert.equal(sharePage.headers['content-security-policy'], undefined);
  assert.match(sharePage.text, /window\.resourcePolicyExecuted = true/);
});
