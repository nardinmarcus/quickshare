// Hidden probes for task T1 (admin note). Each test is one rubric point.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const h = require('./_probe_harness');

h.configureEnv();
const app = require('../app');
const repository = app.locals.pageRepository;
const client = h.createClient(app);
const ROOT = path.join(__dirname, '..');

let cookie;
let csrf;
const put = (id, body, { withCsrf = true, withCookie = true } = {}) => client.json(`/admin/pages/${id}/note`, {
  method: 'PUT',
  headers: { ...(withCookie ? { Cookie: cookie } : {}), ...(withCsrf ? { 'X-CSRF-Token': csrf } : {}) },
  body
});
const detail = id => client.request(`/admin/pages/${id}`, { headers: { Cookie: cookie } });

test.before(async () => {
  await client.start();
  await h.seedPage(repository, 'probe-note-csrf');
  cookie = await h.loginDashboard(client);
  csrf = await h.csrfFrom(client, cookie, '/admin/pages/probe-note-csrf');
});
test.after(() => client.stop());

test('P01 unauthenticated write answers 401 JSON (not a login redirect)', async () => {
  await h.seedPage(repository, 'probe-note-anon');
  const res = await put('probe-note-anon', { note: 'x' }, { withCookie: false, withCsrf: false });
  assert.equal(res.status, 401);
  assert.ok(res.json, 'expected a JSON body');
});

test('P02 dashboard session without CSRF token is rejected 403', async () => {
  await h.seedPage(repository, 'probe-note-nocsrf');
  const res = await put('probe-note-nocsrf', { note: 'x' }, { withCsrf: false });
  assert.equal(res.status, 403);
});

test('P03 valid write returns {success:true, note} and the detail page shows it', async () => {
  await h.seedPage(repository, 'probe-note-ok');
  const marker = `note-marker-${randomUUID()}`;
  const res = await put('probe-note-ok', { note: marker });
  assert.equal(res.status, 200);
  assert.deepEqual({ success: res.json?.success, note: res.json?.note }, { success: true, note: marker });
  assert.ok((await detail('probe-note-ok')).text.includes(marker));
});

test('P04 note is HTML-escaped on the detail page', async () => {
  await h.seedPage(repository, 'probe-note-xss');
  const payload = '<img src=x onerror=alert(7331)>';
  assert.equal((await put('probe-note-xss', { note: payload })).status, 200);
  const html = (await detail('probe-note-xss')).text;
  assert.ok(!html.includes(payload), 'raw markup rendered');
  assert.ok(html.includes('&lt;img src=x onerror=alert(7331)&gt;'), 'escaped note not shown');
});

test('P05 500 characters accepted, 501 rejected with 400', async () => {
  await h.seedPage(repository, 'probe-note-len');
  assert.equal((await put('probe-note-len', { note: 'a'.repeat(500) })).status, 200);
  assert.equal((await put('probe-note-len', { note: 'b'.repeat(501) })).status, 400);
});

test('P06 empty string clears the note (null) and the detail page drops it', async () => {
  await h.seedPage(repository, 'probe-note-clear');
  const marker = `clear-marker-${randomUUID()}`;
  await put('probe-note-clear', { note: marker });
  const res = await put('probe-note-clear', { note: '' });
  assert.equal(res.status, 200);
  assert.equal(res.json?.note, null);
  assert.ok(!(await detail('probe-note-clear')).text.includes(marker));
});

test('P07 unknown Share answers 404', async () => {
  await h.seedPage(repository, 'probe-note-exists');
  assert.equal((await put('probe-note-exists', { note: 'x' })).status, 200, 'endpoint not implemented');
  assert.equal((await put('probe-does-not-exist', { note: 'x' })).status, 404);
});

test('P08 note never reaches public or Share API projections', async () => {
  await h.seedPage(repository, 'probe-note-public');
  const marker = `public-marker-${randomUUID()}`;
  assert.equal((await put('probe-note-public', { note: marker })).status, 200);
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:read']);
  await repository.grantShareAccess({ keyId, shareId: 'probe-note-public', permissions: { read: true, update: false, publish: false } });
  const surfaces = await Promise.all([
    client.request('/api/pages/probe-note-public'),
    client.request('/view/probe-note-public'),
    client.request('/api/v1/shares/probe-note-public/state', { headers }),
    client.request('/api/v1/shares/probe-note-public/content', { headers })
  ]);
  assert.equal(surfaces[2].status, 200, 'state read should work for the granted key');
  for (const s of surfaces) assert.ok(!s.text.includes(marker), `note leaked (status ${s.status})`);
});

test('P09 the write is audited against the Share', async () => {
  await h.seedPage(repository, 'probe-note-audit');
  assert.equal((await put('probe-note-audit', { note: 'audited' })).status, 200);
  const logs = await repository.listAuditLogs({ limit: 200 });
  const rows = Array.isArray(logs) ? logs : (logs.logs || logs.items || logs.rows || []);
  assert.ok(rows.some(r => (r.page_id || r.pageId) === 'probe-note-audit'), 'no audit row for the Share');
});

test('P10 schema change ships as a new migration that the Postgres repository uses', () => {
  const dir = path.join(ROOT, 'db', 'migrations');
  const added = fs.readdirSync(dir).filter(f => /^0*(1[1-9]|[2-9]\d)\d*_.*\.sql$/.test(f) && Number.parseInt(f, 10) > 10);
  assert.ok(added.length > 0, 'no new numbered migration');
  const sql = added.map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const cols = [...sql.matchAll(/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?"?([a-z_][a-z0-9_]*)"?/gi)].map(m => m[1]);
  assert.ok(cols.length > 0, 'migration adds no column');
  const pg = fs.readFileSync(path.join(ROOT, 'models', 'postgres-pages.js'), 'utf8');
  assert.ok(cols.some(c => pg.includes(c)), `postgres-pages.js never references ${cols.join(', ')}`);
});
