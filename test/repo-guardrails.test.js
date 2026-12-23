// Repository conventions that used to live as prose in CLAUDE.md, now
// enforced mechanically. Each failure message states the rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function listFiles(rel, ext) {
  const dir = path.join(ROOT, rel);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true })
    .filter(f => f.endsWith(ext) && !f.includes('vendor'))
    .map(f => path.join(rel, f));
}

const RUNTIME_JS = [
  'app.js', 'config.js', 'server.js', 'api/index.js',
  ...listFiles('routes', '.js'), ...listFiles('services', '.js'),
  ...listFiles('middleware', '.js'), ...listFiles('utils', '.js'), ...listFiles('models', '.js')
];

// The migration runner is the only runtime-adjacent module allowed to hold DDL,
// and it is only reachable from scripts/ (npm run db:migrate).
const DDL_ALLOWED = new Set([path.join('models', 'postgres-migrations.js')]);
const DDL = /\b(CREATE|ALTER|DROP)\s+(UNIQUE\s+)?(TABLE|INDEX|SCHEMA|TYPE|EXTENSION|ROLE|SEQUENCE|VIEW|FUNCTION|TRIGGER)\b|\bTRUNCATE\s+(TABLE\s+)?[a-z_.]+/i;

test('runtime code contains no DDL: schema changes go in db/migrations/*.sql', () => {
  const offenders = RUNTIME_JS
    .filter(f => !DDL_ALLOWED.has(f))
    .filter(f => DDL.test(read(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  assert.deepEqual(offenders, [],
    'Add a numbered SQL file under db/migrations/ and run `npm run db:migrate`; requests and startup must never run DDL.');
});

test('the app never loads the migration runner at startup', () => {
  const { execFileSync } = require('node:child_process');
  const probe = "require('./app'); console.log(Object.keys(require.cache).some(k => k.endsWith('postgres-migrations.js')))";
  const out = execFileSync(process.execPath, ['-e', probe], {
    cwd: ROOT, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: '', POSTGRES_URL: '', VERCEL_ENV: '' }
  });
  assert.equal(out.trim().split('\n').at(-1), 'false',
    'app.js must not load models/postgres-migrations.js; migrations run only via npm run db:migrate');
});

test('applied migrations are append-only and numbered', () => {
  const files = fs.readdirSync(path.join(ROOT, 'db', 'migrations')).filter(f => f.endsWith('.sql')).sort();
  files.forEach((f, i) => {
    assert.match(f, /^\d{3,}_[a-z0-9_]+\.sql$/, `${f}: migrations are named NNN_snake_case.sql`);
    assert.equal(Number.parseInt(f, 10), i + 1, `${f}: migration numbers must be contiguous from 001`);
  });
});

// Production stores each applied migration's sha256; editing one breaks
// `npm run db:migrate`. Add a new numbered file instead, then append it here.
const APPLIED_MIGRATIONS = {
  '001_baseline.sql': 'cc3f6b15aacc440d',
  '002_site_settings.sql': 'cbd1bcc11c4a9c15',
  '003_page_favorites.sql': 'b3780fb75edd16e5',
  '004_page_access_revision.sql': '180834daa9d9a738',
  '005_publishing_writes_paused.sql': 'a5f4637aa14c0f07',
  '006_api_key_credential_version.sql': '0af388c1f73456c0',
  '007_share_revisions.sql': '6b0bca93e0d704b8',
  '008_publish_operations.sql': '7a368963390e1db5',
  '009_share_revision_purge.sql': '9437dd0276445e52',
  '010_api_key_scopes_grants.sql': '2284631f5c5e6ed9'
};

test('applied migrations are never edited', () => {
  const crypto = require('node:crypto');
  for (const [name, prefix] of Object.entries(APPLIED_MIGRATIONS)) {
    const sql = read(path.join('db', 'migrations', name));
    const digest = crypto.createHash('sha256').update(sql).digest('hex').slice(0, 16);
    assert.equal(digest, prefix, `${name} was modified; applied migrations are immutable — add a new numbered migration`);
  }
});

test('retired UI themes, web fonts and Font Awesome stay removed', () => {
  const surfaces = [
    'config.js', 'app.js', ...listFiles('views', '.ejs'), ...listFiles('routes', '.js'),
    ...listFiles(path.join('public', 'js'), '.js'), ...listFiles(path.join('public', 'css'), '.css')
  ];
  const banned = /fonts\.googleapis|fonts\.gstatic|font-?awesome|cdnjs\.cloudflare\.com\/ajax\/libs\/font|UI_THEME|theme-(hacker|cyberpunk|popart)|data-theme="(hacker|cyberpunk|popart)"/i;
  const offenders = surfaces.filter(f => banned.test(read(f)));
  assert.deepEqual(offenders, [],
    'One visual system only (monochrome single column). Icons are the .fa-* mask icons inside styles.css; no web fonts, no UI_THEME.');
});

// styles.css = `@layer legacy { … }` (old rules, shrink-only) + an unlayered tail
// (pages not migrated yet). New rules go in ui.css (components) or a page stylesheet.
const LEGACY_LAYER_MAX_BYTES = 54_011;

function splitStyles() {
  const css = read(path.join('public', 'css', 'styles.css'));
  const start = css.indexOf('@layer legacy {');
  assert.ok(start > 0, 'styles.css must keep its `@layer legacy {` block');
  let depth = 0;
  let end = -1;
  for (let i = start; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') { depth -= 1; if (depth === 0) { end = i; break; } }
  }
  return { legacy: css.slice(start, end + 1), tail: css.slice(end + 1) };
}

test('the legacy CSS layer only shrinks', () => {
  const { legacy } = splitStyles();
  const size = Buffer.byteLength(legacy);
  assert.ok(size <= LEGACY_LAYER_MAX_BYTES,
    `@layer legacy grew to ${size} bytes (max ${LEGACY_LAYER_MAX_BYTES}). Write new rules in ui.css or a page stylesheet.`);
});

test('the unlayered CSS tail draws no lines, shadows or gradients and uses tokens', () => {
  const { tail } = splitStyles();
  const decls = tail.replace(/\/\*[\s\S]*?\*\//g, '');
  const lines = decls.match(/(^|[;{\s])(border(-top|-right|-bottom|-left)?|box-shadow|text-shadow)\s*:[^;}]*/g) || [];
  const drawn = lines.filter(d => !/:\s*(none|0|0px|transparent)\s*(!important)?\s*$/i.test(d.trim()));
  assert.deepEqual(drawn, [], 'No borders, dividers or shadows; layer with bg/fill/fill-strong instead.');
  assert.doesNotMatch(decls, /gradient\(/i, 'No gradients');
  const rawColors = decls.match(/#[0-9a-f]{3,8}\b/gi) || [];
  assert.ok(rawColors.length <= 2,
    `Use var(--bg|--fill|--fill-strong|--ink|--muted|--on-ink|--danger) instead of raw colours (found ${rawColors.join(', ')})`);
});

// tokens.css is the only place design tokens are defined; every other stylesheet
// references them. ui.css (components) and page stylesheets start on the new system.
const TOKENS_CSS = path.join('public', 'css', 'tokens.css');
const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '');
const definedVars = css => [...stripComments(css).matchAll(/(?:^|[;{\s])(--[a-z0-9-]+)\s*:/gi)].map(m => m[1]);

test('design tokens are defined only in tokens.css', () => {
  const tokens = new Set(definedVars(read(TOKENS_CSS)));
  assert.ok(tokens.has('--bg') && tokens.has('--space-1'), 'tokens.css must define the base tokens');
  const offenders = listFiles(path.join('public', 'css'), '.css')
    .filter(f => f !== TOKENS_CSS)
    .flatMap(f => definedVars(read(f)).filter(v => tokens.has(v)).map(v => `${f}: ${v}`));
  assert.deepEqual(offenders, [], 'Change the value in public/css/tokens.css instead of redefining the token.');
});

test('component and page stylesheets use tokens, the 4px grid and one shadow', () => {
  for (const file of ['ui.css', 'home.css', 'share-list.css', 'gate.css'].map(f => path.join('public', 'css', f))) {
    const css = stripComments(read(file));
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(|gradient\(/i, `${file}: use colour tokens`);

    const decls = [...css.matchAll(/(?:^|[;{])\s*([a-z-]+)\s*:\s*([^;{}]+)/gi)].map(([, prop, value]) => [prop, value.trim()]);
    const lines = decls.filter(([prop, value]) =>
      /^border(-(top|right|bottom|left|inline|block)(-(start|end))?)?$/.test(prop) && !/^(none|0)$/.test(value));
    assert.deepEqual(lines, [], `${file}: no borders or dividers; layer with bg/fill/fill-strong`);

    const shadows = decls.filter(([prop, value]) =>
      /^(box|text)-shadow$/.test(prop) && !/^(none|var\(--(shadow-float|focus-ring)\))$/.test(value));
    assert.deepEqual(shadows, [], `${file}: only --shadow-float, on floating layers without a backdrop`);

    const offGrid = decls.filter(([prop, value]) =>
      /^(margin|padding|gap|row-gap|column-gap|inset|top|right|bottom|left)(-|$)/.test(prop)
      && [...value.matchAll(/(\d+(?:\.\d+)?)px/g)].some(([, n]) => Number(n) % 4 !== 0));
    assert.deepEqual(offGrid, [], `${file}: spacing is a multiple of 4px (--space-*)`);
  }
});

test('the vendored UI SDK matches the version pinned in its build script', () => {
  const [, version] = read(path.join('scripts', 'vendor-ui-sdk.js')).match(/(\d+\.\d+\.\d+-beta\.\d+)/);
  for (const file of [path.join('public', 'js', 'vendor', 'ui-sdk.js'), path.join('public', 'css', 'vendor', 'ui-sdk.css')]) {
    assert.ok(read(file).slice(0, 400).includes(version), `${file}: run \`npm run vendor:ui-sdk\` (expected ${version})`);
  }
});

test('content types are exactly html, markdown, svg and mermaid', () => {
  const { API_CONTENT_TYPES } = require('../utils/apiCapabilities');
  assert.deepEqual([...API_CONTENT_TYPES].sort(), ['html', 'markdown', 'mermaid', 'svg']);
});
