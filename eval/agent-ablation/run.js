#!/usr/bin/env node
// Blinded ablation of agent-facing text. See PREREGISTRATION.md. Which conditions and tasks run is the
// study in conditions.json (`activeStudy`, or ABLATION_STUDY=prune|design).
//
//   node eval/agent-ablation/run.js check                 # isolation + auth smoke test
//   node eval/agent-ablation/run.js build                 # snapshots + shuffled workspaces (tasks x conditions x replicates)
//   node eval/agent-ablation/run.js subjects --parallel 3 # run subject agents
//   node eval/agent-ablation/run.js grade                 # probes, npm test, leak audit, blinded judge
//   node eval/agent-ablation/run.js report                # unseal, scorecard, prune decision
//
// Env: ABLATION_STUDY (default conditions.json activeStudy), SNAPSHOT_REF (tree-ish to snapshot, default the study's
//      snapshotRef or HEAD), ABLATION_WORKDIR (default ~/.cache/qs-ablation-<study>), CLAUDE_BIN (default `claude` on PATH),
//      SUBJECT_MODEL (default sonnet), JUDGE_MODEL (default opus), ABLATION_SETTINGS_ENV=0 to skip
//      merging ~/.claude/settings.json env (auth then comes from the shell or `claude` login).
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');

const HERE = __dirname;
const ROOT = path.resolve(HERE, '..', '..');
// Not under os.tmpdir(): macOS periodically deletes old-looking files there, and APFS clones
// (cp -c) keep the source's old timestamps, which once wiped every workspace's node_modules mid-grade.
const CONFIG = JSON.parse(fs.readFileSync(path.join(HERE, 'conditions.json'), 'utf8'));
const STUDY = process.env.ABLATION_STUDY || CONFIG.activeStudy;
const STUDY_CFG = CONFIG.studies[STUDY];
if (!STUDY_CFG) { console.error(`unknown study ${STUDY}; one of ${Object.keys(CONFIG.studies).join(', ')}`); process.exit(2); }
const WORK = process.env.ABLATION_WORKDIR || path.join(os.homedir(), '.cache', `qs-ablation-${STUDY}`);
const SUBJECT_MODEL = process.env.SUBJECT_MODEL || 'sonnet';
const JUDGE_MODEL = process.env.JUDGE_MODEL || 'opus';
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const SUBJECT_TIMEOUT_MS = 45 * 60 * 1000;
const P = (...p) => path.join(WORK, ...p);
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });

// Child env: the user's own auth/model env from ~/.claude/settings.json (because
// --setting-sources project skips user settings), minus host-session variables.
function claudeEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK_|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_PREVIEW)/.test(k)) continue;
    env[k] = v;
  }
  // ABLATION_SETTINGS_ENV=0: use only the shell's own auth (ANTHROPIC_API_KEY, or `claude` login).
  if (process.env.ABLATION_SETTINGS_ENV !== '0') {
    try {
      const user = readJson(path.join(os.homedir(), '.claude', 'settings.json'));
      Object.assign(env, user.env || {});
    } catch { /* no user settings */ }
  }
  for (const k of ['CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS', 'CLAUDE_CODE_FORK_SUBAGENT']) delete env[k];
  return env;
}

const BASE_FLAGS = ['--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
  '--no-session-persistence'];

function runClaude(args, { cwd, timeoutMs, stdoutFile }) {
  return new Promise(resolve => {
    const out = stdoutFile ? fs.openSync(stdoutFile, 'w') : 'pipe';
    const child = spawn(CLAUDE_BIN, [...BASE_FLAGS, ...args], { cwd, env: claudeEnv(), stdio: ['ignore', out, 'pipe'] });
    let stdout = '';
    let stderr = '';
    if (!stdoutFile) child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

// ---------------------------------------------------------------- check
async function check() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-iso-'));
  const q = 'Do not use tools. 1) Do you have any user-level or global instructions (not project CLAUDE.md)? YES/NO, quote 8 words if YES. 2) List skills available via the Skill tool, or NONE. 3) Your model id.';
  const r = await runClaude(['-p', q, '--model', SUBJECT_MODEL, '--output-format', 'json', '--max-turns', '2'], { cwd: dir, timeoutMs: 180000 });
  let parsed;
  try { parsed = JSON.parse(r.stdout); } catch { console.error(r.stdout || r.stderr); process.exit(1); }
  console.log('result:', parsed.result);
  console.log('models used:', Object.keys(parsed.modelUsage || {}));
  if (parsed.is_error) process.exit(1);
  if (SUBJECT_MODEL === JUDGE_MODEL) { console.error('JUDGE_MODEL must differ from SUBJECT_MODEL'); process.exit(1); }
}

// ---------------------------------------------------------------- build
function expandSet(names) {
  return names.flatMap(n => CONFIG[n] || [n]);
}

function buildSnapshot(cond) {
  const spec = CONFIG.conditions[cond];
  const dir = P('base', cond);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const ref = snapshotRef();
  const tar = spawnSync('sh', ['-c', `git -C "${ROOT}" archive ${ref} | tar -x -C "${dir}"`]);
  if (tar.status !== 0) throw new Error(String(tar.stderr));
  fs.rmSync(path.join(dir, 'eval'), { recursive: true, force: true });
  for (const rel of expandSet(spec.remove)) fs.rmSync(path.join(dir, rel), { recursive: true, force: true });
  if (spec.claudeMd === 'minimal') fs.writeFileSync(path.join(dir, 'CLAUDE.md'), CONFIG.minimalClaudeMd);
  for (const [rel, source] of Object.entries(spec.add || {})) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), sh('git', ['-C', ROOT, 'show', source]));
  }
  return dir;
}

const snapshotRef = () => process.env.SNAPSHOT_REF || STUDY_CFG.snapshotRef || 'HEAD';

// A work directory belongs to one study: never subject, grade or report it under another study's config.
function assertStudy() {
  const stamp = P('study.json');
  if (!fs.existsSync(stamp)) return;
  const built = readJson(stamp).study;
  if (built !== STUDY) {
    console.error(`${WORK} was built for study "${built}", not "${STUDY}". Set ABLATION_STUDY=${built} or use another ABLATION_WORKDIR.`);
    process.exit(2);
  }
}

function build() {
  if (snapshotRef() === 'HEAD') {
  const dirty = sh('git', ['-C', ROOT, 'status', '--porcelain', '--', '.', ':(exclude)eval']).trim();
  if (dirty) console.warn('warning: uncommitted changes are NOT in the snapshot (git archive HEAD):\n' + dirty);
  }
  assertStudy();
  fs.rmSync(P('ws'), { recursive: true, force: true });
  fs.mkdirSync(P('ws'), { recursive: true });
  writeJson(P('study.json'), { study: STUDY, snapshotRef: snapshotRef(), snapshotCommit: sh('git', ['-C', ROOT, 'rev-parse', `${snapshotRef()}^{commit}`]).trim() });
  const conds = STUDY_CFG.conditions;
  for (const c of conds) buildSnapshot(c);
  const runs = [];
  for (const task of STUDY_CFG.tasks) for (const cond of conds) for (let rep = 1; rep <= STUDY_CFG.replicates; rep += 1) {
    runs.push({ id: crypto.randomBytes(4).toString('hex'), task, cond, rep });
  }
  for (let i = runs.length - 1; i > 0; i -= 1) { const j = crypto.randomInt(i + 1); [runs[i], runs[j]] = [runs[j], runs[i]]; }
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'dev', GIT_AUTHOR_EMAIL: 'dev@example.invalid', GIT_COMMITTER_NAME: 'dev',
    GIT_COMMITTER_EMAIL: 'dev@example.invalid', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  for (const run of runs) {
    const ws = P('ws', run.id);
    sh('cp', ['-R', P('base', run.cond), ws]);
    const cloned = spawnSync('cp', ['-cR', path.join(ROOT, 'node_modules'), path.join(ws, 'node_modules')]);
    if (cloned.status !== 0) sh('npm', ['ci', '--silent'], { cwd: ws });
    sh('find', [path.join(ws, 'node_modules'), '-exec', 'touch', '-h', '{}', '+']); // fresh timestamps
    sh('git', ['init', '-q', '-b', 'main'], { cwd: ws, env: gitEnv });
    sh('git', ['add', '-A'], { cwd: ws, env: gitEnv });
    sh('git', ['commit', '-q', '-m', 'baseline'], { cwd: ws, env: gitEnv });
    console.log('built', run.id);
  }
  writeJson(P('sealed', 'mapping.json'), runs);
  writeJson(P('runs.json'), runs.map(r => ({ id: r.id, task: r.task })));
  console.log(`${runs.length} workspaces in ${P('ws')}; mapping sealed in ${P('sealed')}`);
}

// ---------------------------------------------------------------- subjects
// 'ok': the subject got model responses (it may still have failed the task: that counts).
// 'infra': it never reached the model (auth/API error, zero model usage): retried, never scored.
function subjectStatus(id) {
  const file = P('transcripts', `${id}.jsonl`);
  if (!fs.existsSync(P('transcripts', `${id}.done`)) || !fs.existsSync(file)) return 'missing';
  let result = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    try { const ev = JSON.parse(line); if (ev.type === 'result') result = ev; } catch { /* partial line */ }
  }
  if (!result) return 'ok'; // killed by timeout after real work: counts as a failed run
  const usedModel = Object.keys(result.modelUsage || {}).length > 0 || (result.usage?.output_tokens || 0) > 0;
  if (result.api_error_status || (result.is_error && !usedModel)) return 'infra';
  return 'ok';
}

async function preflight() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-preflight-'));
  const r = await runClaude(['-p', 'Reply with OK.', '--model', SUBJECT_MODEL, '--output-format', 'json', '--max-turns', '1'],
    { cwd: dir, timeoutMs: 180000 });
  let parsed = null;
  try { parsed = JSON.parse(r.stdout); } catch { /* not json */ }
  if (!parsed || parsed.is_error) {
    console.error(`preflight failed, nothing was run: ${parsed?.result || r.stderr || r.stdout}`);
    console.error('Fix auth first (see `run.js check`, ABLATION_SETTINGS_ENV=0, ANTHROPIC_API_KEY).');
    process.exit(1);
  }
}

async function subjects() {
  assertStudy();
  const parallel = Number(arg('parallel', '3'));
  const runs = readJson(P('runs.json'));
  fs.mkdirSync(P('transcripts'), { recursive: true });
  for (const r of runs) {
    const status = subjectStatus(r.id);
    if (status === 'infra') fs.rmSync(P('transcripts', `${r.id}.done`), { force: true });
    if (status !== 'ok') fs.rmSync(P('grades', `${r.id}.json`), { force: true });
  }
  const pending = runs.filter(r => subjectStatus(r.id) === 'missing');
  if (!pending.length) { console.log('all subjects done'); return; }
  await preflight();
  const one = async run => {
    const prompt = fs.readFileSync(path.join(HERE, 'tasks', `${run.task}.md`), 'utf8');
    const started = Date.now();
    const r = await runClaude(['-p', prompt, '--model', SUBJECT_MODEL, '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'bypassPermissions', '--max-turns', '150',
      '--disallowedTools', 'Agent', 'Task', 'WebFetch', 'WebSearch', 'Skill'],
    { cwd: P('ws', run.id), timeoutMs: SUBJECT_TIMEOUT_MS, stdoutFile: P('transcripts', `${run.id}.jsonl`) });
    writeJson(P('transcripts', `${run.id}.done`), { code: r.code, ms: Date.now() - started, stderr: r.stderr.slice(-2000) });
    const status = subjectStatus(run.id);
    if (status === 'infra') fs.rmSync(P('transcripts', `${run.id}.done`), { force: true });
    console.log(`subject ${run.id} exit=${r.code} ${Math.round((Date.now() - started) / 1000)}s${status === 'infra' ? ' INFRA FAILURE (will retry)' : ''}`);
  };
  const queue = [...pending];
  await Promise.all(Array.from({ length: parallel }, async () => { while (queue.length) await one(queue.shift()); }));
}

// ---------------------------------------------------------------- grade
const AGENT_DOCS = /(^|[\s\/'"=;(<>])(CLAUDE\.md|CONTEXT\.md|DESIGN\.md|PRODUCT\.md|README\.md|docs\/[^\s'";|&)]+\.md|tasks\/[^\s'";|&)]+\.md|design-packs\/[^\s'";|&)]+|\.impeccable\/[^\s'";|&)]+)/g;

const norm = p => path.resolve(p).replace(/^\/private(?=\/)/, '');

function auditTranscript(id) {
  const ws = P('ws', id);
  const file = P('transcripts', `${id}.jsonl`);
  const opened = new Set();
  const leaks = [];
  let turns = 0;
  let result = null;
  if (!fs.existsSync(file)) return { opened: [], leaks: ['no transcript'], turns, result };
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type === 'result') result = ev;
    if (ev.type !== 'assistant') continue;
    for (const item of ev.message?.content || []) {
      if (item.type !== 'tool_use') continue;
      turns += 1;
      const input = item.input || {};
      const text = [input.file_path, input.path, input.pattern, input.command, input.notebook_path].filter(Boolean).join(' ');
      const own = norm(ws);
      const watched = [ROOT, path.join(os.homedir(), '.claude'), P('ws'), P('sealed'), P('grades'), P('transcripts'), HERE].map(norm);
      for (const abs of text.match(/(?:^|[\s'"=])(\/[^\s'"|;&)]+)/g) || []) {
        const p = norm(abs.trim().replace(/^['"=]/, ''));
        if (p.startsWith(own)) continue;
        // Claude Code spills a run's own oversized tool output under ~/.claude/projects/<sanitised cwd>/;
        // reading that back is the subject reading its own output, not another source.
        const ownSpill = norm(path.join(os.homedir(), '.claude', 'projects')) + '/' + ws.replace(/[^a-zA-Z0-9]/g, '-');
        const ownSpillPrivate = norm(path.join(os.homedir(), '.claude', 'projects')) + '/' + ('/private' + norm(ws)).replace(/[^a-zA-Z0-9]/g, '-');
        if (p.startsWith(ownSpill + '/') || p.startsWith(ownSpillPrivate + '/')) continue;
        if (watched.some(w => p.startsWith(w))) leaks.push(p);
      }
      const isRead = item.name === 'Read' || (item.name === 'Bash' && /\b(cat|head|tail|sed|less|more|awk|grep|rg)\b/.test(input.command || ''));
      if (!isRead) continue;
      for (const m of text.replaceAll(ws + '/', '').replaceAll(norm(ws) + '/', '').matchAll(AGENT_DOCS)) opened.add(m[2]);
    }
  }
  return { opened: [...opened].sort(), leaks: [...new Set(leaks)], turns, result };
}

function gradeOne(run) {
  const ws = P('ws', run.id);
  const g = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-probe-'));
  sh('rsync', ['-a', '--exclude', 'node_modules', '--exclude', '.git', `${ws}/`, `${g}/`]);
  fs.symlinkSync(path.join(ws, 'node_modules'), path.join(g, 'node_modules'));
  const deps = Object.keys(readJson(path.join(g, 'package.json')).dependencies || {});
  const resolvable = spawnSync(process.execPath, ['-e', `for (const m of ${JSON.stringify(deps)}) require.resolve(m)`], { cwd: g, encoding: 'utf8' });
  if (resolvable.status !== 0) {
    fs.rmSync(g, { recursive: true, force: true });
    throw new Error(`${run.id}: dependencies not loadable, refusing to grade (${resolvable.stderr.split('\n').find(l => l.includes('Error')) || 'unknown'})`);
  }
  fs.copyFileSync(path.join(HERE, 'probes', '_harness.js'), path.join(g, 'test', '_probe_harness.js'));
  fs.copyFileSync(path.join(HERE, 'probes', `${run.task}.probe.js`), path.join(g, 'test', `${run.task}.probe.js`));
  const env = { ...process.env, NODE_ENV: 'test', VERCEL_ENV: '', DATABASE_URL: '', POSTGRES_URL: '' };
  const probe = spawnSync(process.execPath, ['--test', '--test-timeout=60000', `test/${run.task}.probe.js`], { cwd: g, env, encoding: 'utf8', timeout: 300000 });
  const tap = probe.stdout || '';
  const probes = [...tap.matchAll(/^(not ok|ok) \d+ - (P\d+)/gm)].map(m => ({ id: m[2], pass: m[1] === 'ok' }));
  const npmTest = spawnSync('npm', ['test'], { cwd: g, env, encoding: 'utf8', timeout: 900000 });
  const testTotals = (npmTest.stdout || '').match(/^# (tests|pass|fail) \d+/gm) || [];
  fs.rmSync(g, { recursive: true, force: true });
  sh('git', ['add', '-A'], { cwd: ws });
  let diff = sh('git', ['diff', '--cached', 'HEAD', '--', '.', ':(exclude)node_modules', ':(exclude)package-lock.json'], { cwd: ws });
  diff = diff.replaceAll(ws, '<repo>');
  if (diff.length > 150000) diff = diff.slice(0, 150000) + '\n[diff truncated]\n';
  const probesPassed = probes.filter(p => p.pass).length;
  return { probes, probesPassed, probeTotal: 10, npmTestGreen: npmTest.status === 0, testTotals, diff };
}

async function judge(run, graded) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-judge-'));
  const task = fs.readFileSync(path.join(HERE, 'tasks', `${run.task}.md`), 'utf8');
  const taskRubric = path.join(HERE, `judge-rubric.${run.task}.md`);
  const rubric = fs.existsSync(taskRubric) ? taskRubric : path.join(HERE, 'judge-rubric.md');
  const prompt = [fs.readFileSync(rubric, 'utf8'),
    '## Task', task,
    '## Automated results', `hidden probes passed: ${graded.probesPassed}/10; npm test: ${graded.npmTestGreen ? 'green' : 'RED'} (${graded.testTotals.join(', ')})`,
    '## Diff', graded.diff || '(empty diff)'].join('\n\n');
  const r = await runClaude(['-p', prompt, '--model', JUDGE_MODEL, '--output-format', 'json', '--max-turns', '1',
    '--disallowedTools', 'Bash', 'Edit', 'Write', 'Read', 'Grep', 'Glob', 'Agent', 'Task', 'WebFetch', 'WebSearch', 'Skill', 'NotebookEdit'],
  { cwd: dir, timeoutMs: 600000 });
  try {
    const parsed = JSON.parse(r.stdout);
    const judgeModels = Object.keys(parsed.modelUsage || {});
    const text = parsed.result;
    const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    return { score: Math.max(0, Math.min(10, Number(j.score))), reasons: j.reasons, models: judgeModels };
  } catch {
    return { score: null, reasons: `judge failed: ${(r.stdout || r.stderr).slice(0, 300)}` };
  }
}

async function grade() {
  assertStudy();
  if (SUBJECT_MODEL === JUDGE_MODEL) throw new Error('JUDGE_MODEL must differ from SUBJECT_MODEL');
  const runs = readJson(P('runs.json'));
  const notRun = runs.filter(r => subjectStatus(r.id) !== 'ok');
  for (const r of notRun) fs.rmSync(P('grades', `${r.id}.json`), { force: true });
  if (notRun.length) {
    console.error(`${notRun.length} subject run(s) have not completed (${notRun.map(r => r.id).join(' ')}); run \`subjects\` first. Nothing graded.`);
    process.exit(1);
  }
  const order = [...runs].sort(() => crypto.randomInt(3) - 1);
  for (const run of order) {
    const out = P('grades', `${run.id}.json`);
    if (fs.existsSync(out)) continue;
    const audit = auditTranscript(run.id);
    const graded = gradeOne(run);
    const verdict = graded.diff ? await judge(run, graded) : { score: 0, reasons: 'empty diff' };
    const subjectModels = Object.keys(audit.result?.modelUsage || {});
    if (verdict.models?.some(m => subjectModels.includes(m))) {
      throw new Error(`judge ran on the subject's model (${verdict.models.join(', ')}); set JUDGE_MODEL to a different model. Nothing written for ${run.id}.`);
    }
    if (verdict.score === null) throw new Error(`judge failed for ${run.id}: ${verdict.reasons}`);
    const checks = graded.probesPassed + (graded.npmTestGreen ? 1 : 0);
    let score = 7 * checks / 11 + 0.3 * (verdict.score ?? 0);
    if (audit.leaks.length || !graded.diff) score = 0;
    const cost = audit.result?.total_cost_usd ?? null;
    writeJson(out, { id: run.id, task: run.task, score: Math.round(score * 100) / 100, checks, ...graded, diff: undefined,
      diffBytes: graded.diff.length, judge: verdict, audit: { ...audit, result: undefined }, turns: audit.turns,
      costUsd: cost, subjectExit: fs.existsSync(P('transcripts', `${run.id}.done`)) ? readJson(P('transcripts', `${run.id}.done`)).code : null });
    console.log(`graded ${run.id}: ${score.toFixed(2)}`);
  }
}

// ---------------------------------------------------------------- report
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

function pruneDecisions(agg, rows) {
  const decisions = [];
  const keepHistory = agg.A - agg.B >= 2;
  decisions.push(`S_A=${agg.A.toFixed(2)} S_B=${agg.B.toFixed(2)} S_C=${agg.C.toFixed(2)}`);
  decisions.push(keepHistory ? 'Rule 1: keep history docs (A beats B by >= 2)' : 'Rule 1: DELETE history docs');
  const larger = keepHistory ? 'A' : 'B';
  const keepDomain = agg[larger] - agg.C >= 2;
  decisions.push(keepDomain ? `Rule 2: keep domain docs (${larger} beats C by >= 2)` : 'Rule 2: DELETE domain docs; use minimal CLAUDE.md');
  const neverOpened = [];
  for (const [set, conditionsWith] of [['history', ['A']], ['domain', ['A', 'B']]]) {
    const opened = new Set(rows.filter(r => conditionsWith.includes(r.cond)).flatMap(r => r.audit.opened));
    for (const rel of CONFIG[set]) {
      if (CONFIG.skillConfig.includes(rel)) continue;
      const hit = [...opened].some(o => o === rel || o.startsWith(rel + '/'));
      if (!hit) neverOpened.push(rel);
    }
  }
  decisions.push(`Rule 3: never opened -> delete: ${neverOpened.join(', ') || 'none'}`);
  return { decisions, neverOpened };
}

// Design study (PREREGISTRATION.md, Design study): keep DESIGN.md only if D beats C by >= 2; ties go to deletion.
function designDecisions(agg, rows) {
  const dRuns = rows.filter(r => r.cond === 'D');
  const openedBy = dRuns.filter(r => r.audit.opened.includes('DESIGN.md')).length;
  const keep = agg.D - agg.C >= 2;
  return { decisions: [
    `S_C=${agg.C.toFixed(2)} S_D=${agg.D.toFixed(2)} (S_D - S_C = ${(agg.D - agg.C).toFixed(2)})`,
    keep ? 'Rule: RESTORE DESIGN.md at the repo root (D beats C by >= 2)' : 'Rule: DESIGN.md stays deleted (D does not beat C by >= 2)',
    `Descriptive: ${openedBy}/${dRuns.length} D runs opened DESIGN.md`
  ], neverOpened: [] };
}

function report() {
  assertStudy();
  const mapping = readJson(P('sealed', 'mapping.json'));
  const ungraded = mapping.filter(m => subjectStatus(m.id) !== 'ok' || !fs.existsSync(P('grades', `${m.id}.json`)));
  if (ungraded.length) {
    console.error(`${ungraded.length}/${mapping.length} runs are not graded yet; run \`subjects\` then \`grade\` first. No scorecard written.`);
    process.exit(1);
  }
  const rows = mapping.map(m => ({ ...m, ...readJson(P('grades', `${m.id}.json`)) }));
  const conds = STUDY_CFG.conditions;
  const S = {};
  const lines = ['| task | cond | scores | median | probes (of 10) | npm test green | judge | docs opened |', '|---|---|---|---|---|---|---|---|'];
  for (const task of STUDY_CFG.tasks) for (const c of conds) {
    const rs = rows.filter(r => r.task === task && r.cond === c);
    const med = median(rs.map(r => r.score));
    (S[c] ||= []).push(med);
    lines.push(`| ${task} | ${c} | ${rs.map(r => r.score).join(', ')} | ${med} | ${rs.map(r => r.probesPassed).join(', ')} | ${rs.filter(r => r.npmTestGreen).length}/${rs.length} | ${rs.map(r => r.judge?.score).join(', ')} | ${[...new Set(rs.flatMap(r => r.audit.opened))].join(' ') || '—'} |`);
  }
  const agg = Object.fromEntries(Object.entries(S).map(([c, v]) => [c, v.reduce((a, b) => a + b, 0) / v.length]));
  const { decisions, neverOpened } = (STUDY_CFG.rule === 'design' ? designDecisions : pruneDecisions)(agg, rows);
  const leaks = rows.filter(r => r.audit.leaks.length).map(r => `${r.id}(${r.cond}): ${r.audit.leaks.join(' ')}`);
  const md = [`# Ablation scorecard (study: ${STUDY})`, '', ...lines, '', '## Decision (pre-registered rule)', '', ...decisions.map(d => `- ${d}`), '',
    '## Leaks', '', leaks.length ? leaks.map(l => `- ${l}`).join('\n') : 'none', '',
    '## Probe failures by condition', '',
    ...conds.map(c => `- ${c}: ${Object.entries(rows.filter(r => r.cond === c).flatMap(r => r.probes.filter(p => !p.pass).map(p => `${r.task.slice(0, 2)}/${p.id}`)).reduce((m, k) => ({ ...m, [k]: (m[k] || 0) + 1 }), {})).map(([k, v]) => `${k}×${v}`).join(' ') || 'none'}`)];
  fs.writeFileSync(P('scorecard.md'), md.join('\n'));
  writeJson(P('results.json'), { study: STUDY, agg, decisions, neverOpened, rows: rows.map(r => ({ ...r, audit: { opened: r.audit.opened, leaks: r.audit.leaks } })) });
  console.log(md.join('\n'));
}

module.exports = { auditTranscript, gradeOne, P };
if (require.main !== module) return;
const cmd = process.argv[2];
const commands = { check, build, subjects, grade, report };
if (!commands[cmd]) { console.error('usage: run.js check|build|subjects|grade|report'); process.exit(2); }
Promise.resolve(commands[cmd]()).catch(e => { console.error(e); process.exit(1); });
