const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

process.env.NODE_ENV = 'test';
process.env.AUTH_ENABLED = 'true';
process.env.AUTH_PASSWORD = 'admin-access';
process.env.ADMIN_DASHBOARD_PASSWORD = 'dashboard-access';
process.env.SHARE_API_KEY = 'admin-access-api-key';
process.env.SESSION_SECRET = 'admin-access-session';

const app = require('../app');

let server;
let baseUrl;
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
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });

    req.on('error', reject);
    req.end(body);
  });
}

test.before(async () => {
  await app.locals.pageRepository.create({
    id: 'admin-accessibility',
    htmlContent: '<h1>Accessible admin</h1>',
    createdAt: Date.now(),
    passwordHash: null,
    encryptedPassword: null,
    isProtected: false,
    codeType: 'html',
    title: 'Accessible admin',
    description: 'Accessibility test record',
    expiresAt: null,
    markdownTheme: null
  });
  await app.locals.pageRepository.createAuditLog({
    action: 'page.create',
    pageId: 'admin-accessibility',
    details: '{"source":"test"}',
    ip: '127.0.0.1'
  });

  await new Promise((resolve) => {
    server = app.listen(0, () => {
      baseUrl = `http://localhost:${server.address().port}`;
      resolve();
    });
  });

  const login = await request('/admin/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'password=dashboard-access'
  });
  dashboardCookie = login.headers['set-cookie']
    .find((value) => value.startsWith('dashboard_admin_session='))
    .split(';')[0];
});

test.after(() => {
  server.close();
});

async function adminRequest(route) {
  return request(route, { headers: { Cookie: dashboardCookie } });
}

test('admin sections share a Chinese navigation with the current page identified', async () => {
  const routes = [
    ['/admin/stats', 'stats'],
    ['/admin/pages', 'pages'],
    ['/admin/apis', 'apis'],
    ['/admin/audit', 'audit'],
    ['/admin/pages/admin-accessibility', 'pages']
  ];

  for (const [route, current] of routes) {
    const response = await adminRequest(route);
    assert.equal(response.status, 200);
    assert.match(response.text, /<nav class="admin-actions admin-nav" aria-label="管理后台">/);
    assert.match(response.text, new RegExp(`data-nav-id="${current}"[^>]+aria-current="page"`));
    assert.match(response.text, />统计</);
    assert.match(response.text, />分享</);
    assert.match(response.text, />API</);
    assert.match(response.text, />审计</);
    assert.match(response.text, />新建</);
    assert.equal(response.text.match(/所有时间均为北京时间/g)?.length, 1);
  }
});

test('admin tables expose captions, column scopes, sorting state, and bounded scrolling', async () => {
  const pages = await adminRequest('/admin/pages?sort=created_at&order=desc');
  const audit = await adminRequest('/admin/audit');
  const apis = await adminRequest('/admin/apis');

  // 分享列表是按分组的列表而不是表格：每组有标题，排序通过菜单里的当前项表达。
  assert.match(pages.text, /<section class="share-group" aria-labelledby="share-group-0">/);
  assert.match(pages.text, /<h2 class="share-group-title" id="share-group-0">/);
  assert.match(pages.text, /<ul class="share-list">/);
  assert.match(pages.text, /<a class="menu-item" href="[^"]+" aria-current="true">创建时间，从新到旧<\/a>/);
  assert.doesNotMatch(pages.text, /<table\b/);

  assert.match(audit.text, /<caption class="sr-only">审计日志<\/caption>/);
  assert.doesNotMatch(audit.text, /<th\b(?![^>]*scope="col")[^>]*>/);
  assert.match(apis.text, /<caption class="sr-only">API 密钥列表<\/caption>/);
  assert.doesNotMatch(apis.text, /<th\b(?![^>]*scope="col")[^>]*>/);
});

test('statistics include text equivalents for every visual chart', async () => {
  const stats = await adminRequest('/admin/stats');

  assert.match(stats.text, /id="content-types-summary"/);
  assert.match(stats.text, /id="protection-summary"/);
  assert.match(stats.text, /id="top-viewed-summary"/);
  assert.match(stats.text, /id="recent-shares-summary"/);
  assert.match(stats.text, /最近 14 天/);
});

test('homepage access control exposes an accessible switch, live state, and confirmation dialog', async () => {
  const stats = await adminRequest('/admin/stats');
  const settingsScript = fs.readFileSync(
    path.join(__dirname, '../public/js/admin-settings.js'),
    'utf8'
  );
  const css = fs.readFileSync(path.join(__dirname, '../public/css/styles.css'), 'utf8');

  assert.match(stats.text, /id="homepage-access-toggle"[^>]+role="switch"/);
  assert.match(stats.text, /id="homepage-access-status"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.match(stats.text, /id="homepage-access-confirm"[^>]+role="alertdialog"[^>]+aria-modal="true"/);
  assert.match(stats.text, /id="homepage-access-confirm-status"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.match(stats.text, /src="\/js\/admin-settings\.js"/);
  assert.match(settingsScript, /fetch\('\/admin\/settings\/homepage-access'/);
  assert.match(settingsScript, /event\.key !== 'Tab'/);
  assert.match(settingsScript, /event\.key === 'Escape'/);
  assert.match(settingsScript, /lastFocusedElement\.focus\(\)/);
  assert.match(settingsScript, /modal\.getAttribute\('aria-busy'\) === 'true'/);
  assert.match(settingsScript, /toggle\.disabled = true/);
  assert.match(css, /\.admin-access-card\s*\{[^}]*grid-template-columns:/s);
  assert.match(css, /\.admin-access-state\[data-state="public"\]/);
  assert.match(css, /@media \(max-width: 768px\)[\s\S]*?\.admin-access-card\s*\{[^}]*grid-template-columns:\s*1fr/s);
});

test('detail tabs expose complete relationships and keyboard-ready state', async () => {
  const detail = await adminRequest('/admin/pages/admin-accessibility');

  assert.match(detail.text, /class="admin-content-tabs" role="tablist" aria-label="内容视图"/);
  assert.match(detail.text, /id="tab-raw"[^>]+aria-controls="panel-raw"[^>]+tabindex="0"/);
  assert.match(detail.text, /id="tab-rendered"[^>]+aria-controls="panel-rendered"[^>]+tabindex="-1"/);
  assert.match(detail.text, /id="panel-raw"[^>]+aria-labelledby="tab-raw"/);
  assert.match(detail.text, /id="panel-rendered"[^>]+aria-labelledby="tab-rendered"/);
});

test('detail Favorite Share control exposes state, progress, and a 44px target', async () => {
  const detail = await adminRequest('/admin/pages/admin-accessibility');
  const favoriteScript = fs.readFileSync(path.join(__dirname, '../public/js/admin-favorite.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/css/styles.css'), 'utf8');

  assert.match(detail.text, /data-favorite-toggle[^>]+aria-pressed="false"[^>]+aria-busy="false"/);
  assert.match(detail.text, /aria-label="收藏分享 Accessible admin"/);
  assert.match(detail.text, /class="far fa-star admin-favorite-icon"[^>]+aria-hidden="true"/);
  assert.match(favoriteScript, /control\.disabled = true/);
  assert.match(favoriteScript, /control\.setAttribute\('aria-busy', 'true'\)/);
  assert.match(favoriteScript, /if \(control\.getAttribute\('aria-busy'\) === 'true'\) return/);
  assert.match(css, /\.admin-favorite-toggle\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/s);
  assert.match(css, /\.admin-favorite-toggle\[aria-pressed="true"\] \.admin-favorite-icon\s*\{[^}]*color:\s*var\(--primary\)/s);
});

test('list Favorite Share controls expose server state, focus semantics, and 44px targets', async () => {
  const list = await adminRequest('/admin/pages?search=Accessible%20admin');
  const favoriteScript = fs.readFileSync(path.join(__dirname, '../public/js/admin-favorite.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/css/styles.css'), 'utf8');

  assert.match(
    list.text,
    /data-favorite-toggle[^>]+data-page-id="admin-accessibility"[^>]+data-is-favorite="false"[^>]+aria-pressed="false"[^>]+aria-busy="false"[^>]+aria-label="收藏分享 Accessible admin"/
  );
  assert.match(list.text, /class="far fa-star admin-favorite-icon"[^>]+aria-hidden="true"/);
  assert.match(list.text, /src="\/js\/admin-favorite\.js"/);
  assert.match(favoriteScript, /querySelectorAll\('\[data-favorite-toggle\]'\)/);
  assert.match(css, /\.admin-list-favorite-toggle\s*\{[^}]*width:\s*44px[^}]*height:\s*44px/s);
  assert.match(
    css,
    /:where\(a, button, input, textarea, select, \[tabindex\]\):focus-visible\s*\{[^}]*outline:\s*2px solid var\(--primary-light\)[^}]*outline-offset:\s*3px/s
  );
});

test('the delete dialog is the shared alert dialog and tabs support arrow keys', async () => {
  const pages = await adminRequest('/admin/pages');
  const adminScript = fs.readFileSync(path.join(__dirname, '../public/js/admin.js'), 'utf8');
  const detailScript = fs.readFileSync(path.join(__dirname, '../public/js/admin-detail.js'), 'utf8');

  // 焦点圈定、Esc、焦点归位由 UI SDK 的 ui-alert-dialog 负责，页面脚本不再自己实现一套。
  assert.match(pages.text, /<ui-alert-dialog id="delete-modal"/);
  assert.match(pages.text, /<ui-alert-dialog-title>确认删除<\/ui-alert-dialog-title>/);
  assert.match(pages.text, /<ui-alert-dialog-description>[\s\S]*?id="delete-modal-target"/);
  assert.match(pages.text, /<script type="module" src="\/js\/vendor\/ui-sdk\.js[^"]*"/);
  assert.match(adminScript, /function openDeleteModal\(/);
  assert.match(adminScript, /modal\.api\.open\(\)/);
  assert.doesNotMatch(adminScript, /event\.key === 'Tab'|cloneNode/);

  assert.match(detailScript, /ArrowRight/);
  assert.match(detailScript, /ArrowLeft/);
  assert.match(detailScript, /event\.key === 'Home'/);
  assert.match(detailScript, /event\.key === 'End'/);
});

test('busy deletion cannot be dismissed and exposes progress', async () => {
  const pages = await adminRequest('/admin/pages');
  const adminScript = fs.readFileSync(path.join(__dirname, '../public/js/admin.js'), 'utf8');

  assert.match(pages.text, /id="delete-modal-status"[^>]+role="status"[^>]+aria-live="polite"/);
  // `action` + waitUntil：请求没结束前，组件锁住两个按钮，也不响应 Esc 和遮罩点击。
  assert.match(pages.text, /<ui-alert-dialog-close id="delete-modal-confirm" value="confirm" action>/);
  assert.match(adminScript, /modalConfirm\.addEventListener\('action'[\s\S]*?event\.detail\.waitUntil\(/);
  assert.match(adminScript, /modalStatus\.textContent = '正在删除，请稍候…'/);
});

test('detail editor discards hidden invalid passwords and invalidates stale previews', () => {
  const detailScript = fs.readFileSync(path.join(__dirname, '../public/js/admin-detail.js'), 'utf8');

  assert.match(detailScript, /if \(!protectedCheckbox\.checked\) \{[\s\S]*?passwordInput\.value = ''/);
  assert.match(detailScript, /protectedCheckbox\.checked && customPassword && !customPasswordPattern\.test\(customPassword\)/);
  assert.match(detailScript, /if \(protectedCheckbox\.checked && customPassword\) payload\.password = customPassword/);
  assert.match(detailScript, /function resetRenderedPreview\(\)/);
  assert.match(detailScript, /resetRenderedPreview\(\);/);
});

test('time-bearing admin clients load the shared Beijing time policy first', async () => {
  const detail = await adminRequest('/admin/pages/admin-accessibility');
  const apis = await adminRequest('/admin/apis');

  assert.match(detail.text, /src="\/js\/admin-time\.js"[\s\S]+src="\/js\/admin-detail\.js"/);
  assert.match(apis.text, /src="\/js\/admin-time\.js"[\s\S]+src="\/js\/admin-apis\.js"/);
});

test('global feedback, focus, targets, and responsive admin CSS are accessible', async () => {
  const pages = await adminRequest('/admin/pages');
  const css = fs.readFileSync(path.join(__dirname, '../public/css/styles.css'), 'utf8');

  assert.match(pages.text, /id="error-toast"[^>]+role="alert"[^>]+aria-atomic="true"/);
  assert.match(pages.text, /id="success-toast"[^>]+role="status"[^>]+aria-live="polite"/);
  assert.match(css, /:focus-visible/);
  assert.doesNotMatch(css, /\.admin-actions\s*\{[^}]*flex-wrap:\s*nowrap/s);
  assert.match(css, /\.admin-actions\s*\{[^}]*flex-wrap:\s*wrap/s);
  assert.match(css, /\.admin-table-wrap::?-webkit-scrollbar[\s\S]*?height:\s*8px/);
  assert.match(css, /\.admin-delete-btn[\s\S]*?min-height:\s*44px/);
});

test('trusted application pages do not execute third-party syntax highlighting', () => {
  const header = fs.readFileSync(path.join(__dirname, '../views/partials/header.ejs'), 'utf8');
  const footer = fs.readFileSync(path.join(__dirname, '../views/partials/footer.ejs'), 'utf8');

  assert.doesNotMatch(header, /highlight\.js/);
  assert.doesNotMatch(footer, /highlight\.js/);
  assert.doesNotMatch(footer, /syntax-highlight\.js/);
});

test('sandboxed content highlighting degrades safely when the CDN is unavailable', () => {
  const contentRenderer = fs.readFileSync(path.join(__dirname, '../utils/contentRenderer.js'), 'utf8');

  assert.equal((contentRenderer.match(/if \(window\.hljs\) \{/g) || []).length, 2);
});

test('password entry and mutation flows expose labels, live updates, and busy state', () => {
  const login = fs.readFileSync(path.join(__dirname, '../views/login.ejs'), 'utf8');
  const homepage = fs.readFileSync(path.join(__dirname, '../views/index.ejs'), 'utf8');
  const password = fs.readFileSync(path.join(__dirname, '../views/password.ejs'), 'utf8');
  const passwordScript = fs.readFileSync(path.join(__dirname, '../public/js/password.js'), 'utf8');
  const detail = fs.readFileSync(path.join(__dirname, '../views/admin-page-detail.ejs'), 'utf8');
  const detailScript = fs.readFileSync(path.join(__dirname, '../public/js/admin-detail.js'), 'utf8');

  assert.match(login, /<label[^>]+for="password-input"/);
  assert.match(homepage, /id="password-mode-summary"[^>]+aria-live="polite"/);
  assert.match(homepage, /id="custom-password-hint"[^>]+aria-live="polite"/);
  assert.match(password, /<form[^\n]*id="passwordForm"[^\n]*aria-busy="false"/);
  assert.match(password, /src="\/js\/password\.js"/);
  assert.match(passwordScript, /setAttribute\('aria-busy'/);
  assert.match(detail, /id="edit-form"[^>]+aria-busy="false"/);
  assert.match(detail, /id="protection-hint"[^>]+aria-live="polite"/);
  assert.match(detailScript, /editForm\.setAttribute\('aria-busy'/);
});

test('custom password inputs never silently truncate with maxlength', () => {
  const inputTagFor = (template, id) => {
    const idIndex = template.indexOf(`id="${id}"`);
    assert.ok(idIndex >= 0, `${id} input exists`);
    const start = template.lastIndexOf('<input', idIndex);
    const end = template.indexOf('>', idIndex);
    assert.ok(start >= 0 && end > start, `${id} input tag is well-formed`);
    return template.slice(start, end + 1);
  };

  const homepage = fs.readFileSync(path.join(__dirname, '../views/index.ejs'), 'utf8');
  const detail = fs.readFileSync(path.join(__dirname, '../views/admin-page-detail.ejs'), 'utf8');

  // A maxlength attribute makes the browser clip an over-long password
  // before the 4-12 validation can ever see it, so the stored password
  // silently differs from what the user typed. The rule must be enforced
  // by validation with a visible error, never by silent truncation.
  assert.doesNotMatch(inputTagFor(homepage, 'custom-password-input'), /maxlength/);
  assert.doesNotMatch(inputTagFor(detail, 'edit-password'), /maxlength/);

  // The homepage hint states the length rule up front, not only in errors.
  assert.match(homepage, /id="custom-password-hint"[^>]*>4–12 位，仅可包含英文字母、数字及/);
});
