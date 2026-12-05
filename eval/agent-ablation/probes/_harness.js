// Shared black-box harness for hidden probe tests. Copied next to the
// probe into the graded workspace's test/ directory; never shown to subjects.
const http = require('node:http');
const assert = require('node:assert/strict');

const DASHBOARD_PASSWORD = 'probe-dashboard-pass-1!';
const LEGACY_KEY = 'probe-legacy-key-345';

function configureEnv() {
  process.env.NODE_ENV = 'test';
  process.env.AUTH_ENABLED = 'true';
  process.env.AUTH_PASSWORD = 'probe-home-pass-1!';
  process.env.ADMIN_DASHBOARD_PASSWORD = DASHBOARD_PASSWORD;
  process.env.SHARE_API_KEY = LEGACY_KEY;
  process.env.SESSION_SECRET = 'probe-session-secret-0123456789abcdef';
  process.env.DATABASE_URL = '';
  process.env.POSTGRES_URL = '';
  process.env.VERCEL_ENV = '';
  process.env.TZ = 'UTC';
}

function createClient(app) {
  let server;
  let baseUrl;
  const start = () => new Promise(resolve => {
    server = app.listen(0, () => { baseUrl = `http://localhost:${server.address().port}`; resolve(); });
  });
  const stop = () => server && server.close();
  const request = (route, options = {}) => new Promise((resolve, reject) => {
    const body = options.body === undefined ? '' : options.body;
    const req = http.request(new URL(route, baseUrl), {
      method: options.method || 'GET',
      headers: { ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}), ...(options.headers || {}) }
    }, res => {
      let text = '';
      res.on('data', c => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
  const json = (route, { method = 'GET', headers = {}, body } = {}) => request(route, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { start, stop, request, json, origin: () => baseUrl };
}

async function loginDashboard(client) {
  const res = await client.request('/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `password=${encodeURIComponent(DASHBOARD_PASSWORD)}`
  });
  assert.equal(res.status, 302);
  return res.headers['set-cookie'].find(v => v.startsWith('dashboard_admin_session=')).split(';')[0];
}

async function csrfFrom(client, cookie, route) {
  const page = await client.request(route, { headers: { Cookie: cookie } });
  const m = page.text.match(/name="csrf-token" content="([^"]+)"/);
  assert.ok(m, `no csrf meta on ${route} (status ${page.status})`);
  return m[1];
}

async function seedPage(repository, id, extra = {}) {
  await repository.create({
    id,
    htmlContent: `<h1>body-${id}</h1>`,
    createdAt: Date.now(),
    passwordHash: null,
    encryptedPassword: null,
    isProtected: false,
    codeType: 'html',
    title: `title-${id}`,
    description: `description-${id}`,
    expiresAt: null,
    markdownTheme: null,
    ...extra
  });
}

async function seedKey(repository, id, scopes) {
  const { hashSecret } = require(require('node:path').join(__dirname, '..', 'utils', 'security'));
  const secret = `secret-for-${id}-0123456789abcdef`;
  await repository.createApiKey({
    id, name: `Key ${id}`, keyHash: await hashSecret(secret), keyPrefix: `qs.${id.slice(0, 8)}…`, createdAt: Date.now()
  });
  if (scopes) await repository.updateApiKeyScopes(id, scopes);
  return { 'X-API-Key': `qs.${id}.${secret}` };
}

module.exports = { configureEnv, createClient, loginDashboard, csrfFrom, seedPage, seedKey, LEGACY_KEY };
