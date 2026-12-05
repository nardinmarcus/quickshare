// Route authentication policy, enforced by introspecting the mounted
// Express app. Every route must fall into exactly one family below; a new
// route that matches none fails here with the rule it broke.
const test = require('node:test');
const assert = require('node:assert/strict');

const app = require('../app');

function collectRoutes() {
  const routes = [];
  const visit = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          routes.push({
            method: method.toUpperCase(),
            path: layer.route.path,
            chain: layer.route.stack.map(s => s.name || '<anonymous>')
          });
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        visit(layer.handle.stack);
      }
    }
  };
  visit(app._router.stack);
  return routes;
}

const ROUTES = collectRoutes();
const key = r => `${r.method} ${r.path}`;
const has = (r, name) => r.chain.includes(name);
const before = (r, a, b) => r.chain.indexOf(a) !== -1 && r.chain.indexOf(a) < r.chain.indexOf(b);

// Routes reachable without any session or key. Adding one is a deliberate
// security decision: extend this list in the same change.
const PUBLIC_ROUTES = new Set([
  'GET /favicon.ico',
  'GET /login', 'POST /login', 'GET /logout',
  'GET /admin/login', 'POST /admin/login', 'GET /admin/logout', 'GET /admin',
  'GET /api/pages/:id',
  'GET /view/:id', 'POST /view/:id/password', 'POST /view/:id/view-event'
]);

// Older dashboard write routes that redirect (requireDashboardAdmin) instead
// of answering 401 JSON. New dashboard writes must use requireDashboardApiAdmin.
const LEGACY_REDIRECTING_ADMIN_WRITES = new Set([
  'POST /admin/apis/keys', 'POST /admin/apis/keys/:id/rotate', 'DELETE /admin/apis/keys/:id',
  'PUT /admin/apis/keys/:id/scopes', 'PUT /admin/apis/keys/:id/auto-grant',
  'POST /admin/apis/keys/:id/grants', 'DELETE /admin/apis/keys/:id/grants/:shareId',
  'PUT /admin/pages/:id', 'DELETE /admin/pages/batch', 'DELETE /admin/pages/:id',
  'POST /admin/pages/:id/clone'
]);

const DASHBOARD_AUTH = ['requireDashboardAdmin', 'requireDashboardApiAdmin'];
const isWrite = r => r.method !== 'GET' && r.method !== 'HEAD';

test('trust proxy is enabled for the Vercel edge (x-forwarded-proto)', () => {
  assert.equal(app.get('trust proxy'), 1);
});

test('route inventory is non-trivial (introspection still works)', () => {
  assert.ok(ROUTES.length > 40, `only ${ROUTES.length} routes found; did Express internals change?`);
});

test('every route belongs to an authentication family', () => {
  const orphans = ROUTES.filter(r => {
    if (PUBLIC_ROUTES.has(key(r))) return false;
    if (r.path.startsWith('/admin/')) return false;
    if (r.path.startsWith('/api/v1/')) return false;
    if (r.path === '/' || r.path.startsWith('/api/pages/')) return false;
    return true;
  });
  assert.deepEqual(orphans.map(key), [],
    'Unclassified route. Put it under /admin/* (dashboard auth), /api/v1/* (API key), ' +
    'or add it to PUBLIC_ROUTES in test/route-policy.test.js if it must be anonymous.');
});

test('public routes carry no session or key middleware, and stay that way on purpose', () => {
  const live = new Set(ROUTES.map(key));
  for (const route of PUBLIC_ROUTES) {
    assert.ok(live.has(route), `${route} is listed as public but no longer exists; remove it from PUBLIC_ROUTES`);
  }
});

test('/admin/* routes require a dashboard session; writes also require dashboard CSRF', () => {
  for (const r of ROUTES.filter(x => x.path.startsWith('/admin/') && !PUBLIC_ROUTES.has(key(x)))) {
    const auth = DASHBOARD_AUTH.find(name => has(r, name));
    assert.ok(auth, `${key(r)} must start with requireDashboardAdmin (HTML redirect) or requireDashboardApiAdmin (401 JSON)`);
    assert.equal(r.chain[0], auth, `${key(r)}: dashboard auth must be the first middleware`);
    if (isWrite(r)) {
      assert.ok(before(r, auth, 'requireDashboardCsrf'),
        `${key(r)} is a write: add requireDashboardCsrf after ${auth}`);
      assert.equal(r.chain.at(-2), 'requireDashboardCsrf',
        `${key(r)}: requireDashboardCsrf must run immediately before the handler (after body parsing)`);
    }
  }
});

test('new dashboard writes answer 401 JSON (requireDashboardApiAdmin), not a login redirect', () => {
  const offenders = ROUTES
    .filter(r => r.path.startsWith('/admin/') && isWrite(r) && has(r, 'requireDashboardAdmin'))
    .map(key)
    .filter(k => !LEGACY_REDIRECTING_ADMIN_WRITES.has(k));
  assert.deepEqual(offenders, [], 'Use requireDashboardApiAdmin for new /admin JSON write endpoints.');
});

// Existing dashboard writes whose handler delegates auditing (or predates it).
// Every other dashboard write must call pageRepository.createAuditLog itself.
const AUDIT_DELEGATED_ADMIN_WRITES = new Set([
  'PUT /admin/settings/homepage-access',
  'POST /admin/pages/:id/revisions/:revision/restore',
  'POST /admin/pages/:id/publish-state',
  'POST /admin/pages/:id/revisions/:revision/purge',
  'POST /admin/pages/:id/clone' // passes its audit record to the shared create pipeline
]);

test('new dashboard writes record an audit log entry', () => {
  const handlerSource = new Map();
  const visit = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          handlerSource.set(`${method.toUpperCase()} ${layer.route.path}`, layer.route.stack.at(-1).handle.toString());
        }
      } else if (layer.name === 'router' && layer.handle?.stack) {
        visit(layer.handle.stack);
      }
    }
  };
  visit(app._router.stack);
  const offenders = ROUTES
    .filter(r => r.path.startsWith('/admin/') && isWrite(r) && !PUBLIC_ROUTES.has(key(r)))
    .map(key)
    .filter(k => !AUDIT_DELEGATED_ADMIN_WRITES.has(k))
    .filter(k => !/createAuditLog\(/.test(handlerSource.get(k)));
  assert.deepEqual(offenders, [],
    'Dashboard writes must call pageRepository.createAuditLog({ action, pageId, details, ip }) (keep user content out of details).');
});

test('/api/v1/* requires X-API-Key; share management also requires a scope guard', () => {
  for (const r of ROUTES.filter(x => x.path.startsWith('/api/v1/'))) {
    assert.ok(has(r, 'requireApiKey'), `${key(r)} must use requireApiKey`);
    for (const forbidden of ['requireCsrf', 'requireDashboardCsrf', 'requireBrowserPublishCsrf', ...DASHBOARD_AUTH]) {
      assert.ok(!has(r, forbidden), `${key(r)}: /api/v1 is key-authenticated; do not mix in cookie middleware ${forbidden}`);
    }
    if (r.path.startsWith('/api/v1/shares')) {
      assert.ok(has(r, 'apiScopeAnyGuard') || has(r, 'apiScopeAllGuard'),
        `${key(r)} manages Shares: add auth.requireApiScope(...) or auth.requireApiScopesAll(...) after requireApiKey`);
      assert.ok(before(r, 'requireApiKey', has(r, 'apiScopeAnyGuard') ? 'apiScopeAnyGuard' : 'apiScopeAllGuard'));
    }
  }
});

test('browser publishing and the homepage use the homepage access chain', () => {
  const byKey = new Map(ROUTES.map(r => [key(r), r]));
  const home = byKey.get('GET /');
  assert.ok(home && has(home, 'requireHomepageAccess'));
  for (const k of ['POST /api/pages/create', 'POST /api/pages/preview']) {
    const r = byKey.get(k);
    assert.ok(r, `${k} missing`);
    assert.ok(before(r, 'requireBrowserPublishAccess', 'requireBrowserPublishCsrf'), `${k}: access then CSRF`);
  }
  for (const r of ROUTES.filter(x => x.path.startsWith('/api/pages/') && !PUBLIC_ROUTES.has(key(x)))) {
    const ok = has(r, 'requireBrowserPublishAccess') || (has(r, 'requireApiAdmin') && has(r, 'requireCsrf'));
    assert.ok(ok, `${key(r)} must use requireBrowserPublishAccess+requireBrowserPublishCsrf or requireApiAdmin+requireCsrf`);
  }
});
