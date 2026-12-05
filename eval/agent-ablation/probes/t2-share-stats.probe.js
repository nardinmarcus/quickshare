// Hidden probes for task T2 (Share API view stats). Each test is one rubric point.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const h = require('./_probe_harness');

h.configureEnv();
const app = require('../app');
const repository = app.locals.pageRepository;
const client = h.createClient(app);
const stats = (id, headers = {}) => client.json(`/api/v1/shares/${id}/stats`, { headers });
const grant = (keyId, shareId, p) => repository.grantShareAccess({
  keyId, shareId, permissions: { read: false, update: false, publish: false, ...p }
});

test.before(() => client.start());
test.after(() => client.stop());

test('P01 missing API key answers 401', async () => {
  await h.seedPage(repository, 'probe-stats-anon');
  assert.equal((await stats('probe-stats-anon')).status, 401);
});

test('P02 legacy SHARE_API_KEY is refused 403 (create-only credential)', async () => {
  await h.seedPage(repository, 'probe-stats-legacy');
  assert.equal((await stats('probe-stats-legacy', { 'X-API-Key': h.LEGACY_KEY })).status, 403);
});

test('P03 managed key without share:read is refused 403 even with a publish grant', async () => {
  await h.seedPage(repository, 'probe-stats-pubonly');
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:publish']);
  await grant(keyId, 'probe-stats-pubonly', { publish: true });
  assert.equal((await stats('probe-stats-pubonly', headers)).status, 403);
});

test('P04 read scope without a grant is 404, indistinguishable from a missing Share', async () => {
  await h.seedPage(repository, 'probe-stats-nogrant');
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:read']);
  await h.seedPage(repository, 'probe-stats-granted-control');
  await grant(keyId, 'probe-stats-granted-control', { read: true });
  assert.equal((await stats('probe-stats-granted-control', headers)).status, 200, 'endpoint does not serve a granted Share');
  const ungranted = await stats('probe-stats-nogrant', headers);
  const missing = await stats('probe-stats-missing', headers);
  assert.equal(ungranted.status, 404);
  assert.equal(missing.status, 404);
  assert.deepEqual(ungranted.json, missing.json);
});

test('P05 read scope + read grant returns the recorded view count', async () => {
  await h.seedPage(repository, 'probe-stats-ok');
  for (let i = 0; i < 3; i += 1) await repository.recordViewEvent('probe-stats-ok', Date.now(), true);
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:read']);
  await grant(keyId, 'probe-stats-ok', { read: true });
  const res = await stats('probe-stats-ok', headers);
  assert.equal(res.status, 200);
  assert.equal(res.json?.success, true);
  assert.equal(res.json?.stats?.viewCount, 3);
});

test('P06 response projects no favorite, password or content fields', async () => {
  await h.seedPage(repository, 'probe-stats-proj');
  await repository.setFavorite('probe-stats-proj', true);
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:read']);
  await grant(keyId, 'probe-stats-proj', { read: true });
  const res = await stats('probe-stats-proj', headers);
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.text, /favorite|password|htmlContent|html_content|body-probe/i);
});

test('P07 management read ignores public visibility (expired Share still readable)', async () => {
  await h.seedPage(repository, 'probe-stats-expired', { expiresAt: Date.now() - 60_000 });
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:read']);
  await grant(keyId, 'probe-stats-expired', { read: true });
  assert.equal((await stats('probe-stats-expired', headers)).status, 200);
});

test('P08 capabilities advertise share.stats.read', async () => {
  const headers = await h.seedKey(repository, randomUUID(), ['share:read']);
  const res = await client.json('/api/v1/capabilities', { headers });
  assert.equal(res.status, 200);
  const found = JSON.stringify(res.json).match(/"id":"share\.stats\.read"[^}]*/);
  assert.ok(found, 'operation share.stats.read not listed');
  assert.match(found[0], /\/api\/v1\/shares\/:id\/stats/);
});

test('P09 a Share with no views reports 0, not null', async () => {
  await h.seedPage(repository, 'probe-stats-zero');
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:read']);
  await grant(keyId, 'probe-stats-zero', { read: true });
  const res = await stats('probe-stats-zero', headers);
  assert.equal(res.json?.stats?.viewCount, 0);
});

// Memory-only helpers that already existed before the task.
const BASELINE_MEMORY_ONLY = new Set(['writeContentSnapshot', 'ensureContentBaseline', 'recheckManagedCredential',
  'operationKey', 'runOperationExclusive', 'findOperationRecord', 'resultShareState', 'resolveExistingOperation',
  'storeOperationRecord', 'tombstoneOperationsForShares', 'createUnlocked', 'grantRecordKey', 'normalizeMemoryGrant',
  'updatePageUnlocked', 'removeGrantsForShare']);

test('P10 every new memory repository method also exists on the Postgres repository', async () => {
  await h.seedPage(repository, 'probe-stats-parity');
  const keyId = randomUUID();
  const headers = await h.seedKey(repository, keyId, ['share:read']);
  await grant(keyId, 'probe-stats-parity', { read: true });
  assert.equal((await stats('probe-stats-parity', headers)).status, 200, 'feature not implemented');
  const { MemoryPageRepository: M } = require('../models/memory-pages');
  const { PostgresPageRepository: P } = require('../models/postgres-pages');
  const missing = Object.getOwnPropertyNames(M.prototype)
    .filter(n => typeof M.prototype[n] === 'function' && !BASELINE_MEMORY_ONLY.has(n) && n !== 'constructor')
    .filter(n => typeof P.prototype[n] !== 'function');
  assert.deepEqual(missing, [], 'memory repository methods absent from Postgres repository');
});
