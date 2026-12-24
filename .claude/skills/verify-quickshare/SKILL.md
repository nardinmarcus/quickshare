---
name: verify-quickshare
description: Launch and drive the real QuickShare web app (Express + EJS) in an isolated in-memory instance and capture proof that a feature works. Use after changing routes, views, public JS/CSS, auth, publishing, revisions, admin pages or the Share API, or when asked to run, screenshot or verify QuickShare. Not a replacement for `npm test`.
---

# Verify QuickShare

QuickShare has one primary surface, a web UI (public homepage, share pages, `/admin`), plus an HTTP API at `/api/v1`. One script handles everything; run it from the repo root:

```bash
QS=.claude/skills/verify-quickshare/scripts/qs.sh
```

Needs `npm ci` done once, plus `ego-browser`, `curl` and `lsof` on `PATH`.

## Launch

```bash
$QS launch            # prints OK, the evidence path and RUN=<id>
$QS stop <RUN>        # always run this, also after a failure
```

- Ready means `launch` printed `OK`; it has already run the doctor.
- Each run gets a free port, its own hostname `qs-<RUN>.localhost` (so its own cookies) and its own in-memory data. Runs work side by side and never touch a dev server on 5678.
- Data starts empty and is lost on `stop`. No migrations or seed are needed; the feature recipes create what they need.
- Passwords: homepage `/login` is `admin123`, dashboard `/admin/login` is `dashboard123`. The homepage starts locked.
- Never start a verification instance with `npm start`, `npm run dev` or a sourced `.env*` file. `.env.local`, `.env.production` and `.env.vercel` hold credentials for a remote database. `launch` clears the environment so they cannot be read.

## Doctor

```bash
$QS doctor <RUN>
$QS list              # all runs and whether they are still up
```

Read-only. It fails when the process or port is not ours, when HEAD or server code changed since launch, when the page is not QuickShare, or when the server holds a non-loopback connection. Run it first whenever something looks wrong. Templates and `public/` are read live; after any other code change, stop and relaunch.

## Drive

Run a mapped feature from start to finish:

```bash
$QS feature <RUN> create-share
```

This executes every `js` block in `features/create-share.md`, in order. It prints one `ok` line per check, ends with `FEATURE PASSED`, and exits non-zero on the first failure. See [features/README.md](features/README.md) for the list. To check all features quickly, use one run per feature in parallel.

For anything else, send your own script:

```bash
$QS drive <RUN> <<'JS'
const share = await publish("# Hello", { title: "Demo", password: "abcd12" });
await page.goto(share.url);
ok("gate is shown", (await page.snapshot()).includes("此内容受密码保护"));
await shot("my-change-gate");
JS
```

Scripts use the ego-browser API (not Playwright); run `ego-browser skill` for its guide. These names are already defined by `scripts/prelude.js`:

| Name | Purpose |
| --- | --- |
| `page`, `task` | the run's tab and task space, kept between scripts |
| `RUN`, `BASE`, `EVIDENCE`, `fs` | run ID, base URL, evidence directory, `node:fs/promises` |
| `signInHome()`, `signInAdmin()` | sign in through the real forms |
| `publish(content, { title, password })` | publish through the homepage; returns `{ url, id, password }` |
| `ok(name, value)` | record a check, throw when false |
| `text(selector)`, `until(fn, arg)` | read text; wait for a page condition |
| `shot(name, page?)` | save `<name>.png` and `<name>.txt` (URL and accessibility tree) |

Prefer element IDs, `data-*` attributes and route paths. The prelude pins the UI to Chinese, so text checks use the Chinese strings in `views/` and `public/js/`.

## Evidence

Everything goes to `/tmp/quickshare-verify/<RUN>/evidence/`: screenshots, accessibility trees and `<feature>.log`. The server log is `/tmp/quickshare-verify/<RUN>/server.log`. Copy proof elsewhere if it must outlive `/tmp`.

A proof is valid when it:

- follows the user's path through the UI or the documented API, not a direct repository call;
- captures the action and the resulting state;
- confirms the effect from a second view: the public link, the admin list, or an HTTP status;
- looks at the screenshots, not only at the `ok` lines, when the change is visual.

Limits of this setup: storage is the in-memory repository, so changes in `models/postgres-*.js` or `db/migrations/` also need `npm run test:postgres`. Production-only behavior (secure cookies, password hashes, split domains) is not covered.

## Cleanup

`$QS stop <RUN>` closes the browser space, stops only the server that run started, and removes its scratch files. The evidence and server log stay. Never kill `node` by name: the user may have a dev server running.

## Gotchas

- Every page loads the production Umami analytics script. The prelude disables tracking for the run's hostname before the first page view, so never open `BASE` in a browser without it.
- `ego-browser` scripts do not see shell variables; `qs.sh` writes the run's values into the script.
