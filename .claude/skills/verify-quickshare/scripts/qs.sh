#!/usr/bin/env bash
# QuickShare verification harness. Usage: qs.sh launch | doctor RUN | drive RUN [file.js] | feature RUN NAME | stop RUN | list
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
SKILL="$(dirname "$HERE")"
REPO="$(git -C "$HERE" rev-parse --show-toplevel)"
ROOT="/tmp/quickshare-verify"
# Server code Node loads once; views/ and public/ are re-read per request in development.
RUNTIME=(app.js server.js config.js routes models middleware utils services locales node_modules/.package-lock.json)

die() { echo "FAIL: $*" >&2; exit 1; }

load() {
  RUN="${1:-}"
  [[ "$RUN" =~ ^[a-z0-9-]+$ ]] || die "missing or invalid RUN id (see: qs.sh list)"
  DIR="$ROOT/$RUN"
  [[ -f "$DIR/pid" ]] || die "no run $RUN under $ROOT"
  PID="$(cat "$DIR/pid")"; PORT="$(cat "$DIR/port")"
  BASE="http://qs-$RUN.localhost:$PORT"
}

# True only for the server this run started, so a recycled PID is never signalled.
ours() { ps -p "$PID" -o command= 2>/dev/null | grep -qF "$REPO/server.js" \
  && lsof -nP -a -p "$PID" -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; }

launch() {
  [[ -d "$REPO/node_modules/express" ]] || die "dependencies missing: run npm ci in $REPO"
  local run dir port pid
  run="$(date +%m%d%H%M%S)-$$"; dir="$ROOT/$run"
  mkdir -p "$dir/cwd" "$dir/evidence"
  port="$(node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})')"
  # env -i plus an empty cwd: no shell variable and no .env file can reach the app,
  # so it always uses the in-memory repository and never a real database.
  cd "$dir/cwd"
  env -i PATH="$PATH" HOME="$HOME" NODE_ENV=development PORT="$port" DATABASE_URL= POSTGRES_URL= \
    AUTH_PASSWORD=admin123 ADMIN_DASHBOARD_PASSWORD=dashboard123 \
    SESSION_SECRET="$(node -p 'crypto.randomBytes(32).toString("hex")')" \
    nohup node "$REPO/server.js" >"$dir/server.log" 2>&1 </dev/null &
  pid=$!
  echo "$pid" >"$dir/pid"; echo "$port" >"$dir/port"
  git -C "$REPO" rev-parse HEAD >"$dir/revision"
  for _ in $(seq 50); do
    curl -fs -o /dev/null "http://127.0.0.1:$port/login" && break
    kill -0 "$pid" 2>/dev/null || { cat "$dir/server.log" >&2; die "server exited"; }
    sleep 0.2
  done
  doctor "$run"
  echo "RUN=$run"
}

doctor() {
  load "$1"
  ours || die "pid $PID is not our server listening on $PORT (log: $DIR/server.log)"
  [[ "$(cat "$DIR/revision")" == "$(git -C "$REPO" rev-parse HEAD)" ]] || die "HEAD moved since launch; stop and relaunch"
  local changed
  changed="$(cd "$REPO" && find "${RUNTIME[@]}" -type f -newer "$DIR/pid" 2>/dev/null | head -5)"
  [[ -z "$changed" ]] || die "server code changed since launch; stop and relaunch: $changed"
  curl -fsS "$BASE/login" | grep -q 'class="app-title">QuickShare<' || die "$BASE/login is not QuickShare"
  curl -fsS -o /dev/null -w '%{redirect_url}' "$BASE/" | grep -q '/login$' \
    || echo "NOTE: homepage is public in this run (baseline is locked)"
  # Any non-loopback connection would mean the app reached a database or service.
  if lsof -nP -a -p "$PID" -iTCP -sTCP:ESTABLISHED 2>/dev/null | tail -n +2 | grep -vqE '127\.0\.0\.1|\[::1\]'; then
    die "server holds a non-loopback connection; do not drive it"
  fi
  echo "OK run=$RUN pid=$PID url=$BASE revision=$(cut -c1-7 "$DIR/revision") storage=memory"
  echo "evidence: $DIR/evidence"
}

# ego-browser scripts see neither argv nor env, so the run's values are written into the script.
drive() {
  load "$1"
  ours || die "server for $RUN is not running; run doctor"
  { printf 'const RUN=%s, BASE=%s, EVIDENCE=%s, SPACE=%s;\n' \
      "\"$RUN\"" "\"$BASE\"" "\"$DIR/evidence\"" "\"quickshare verify $RUN\""
    cat "$HERE/prelude.js" "${2:--}"; } | ego-browser nodejs
}

# Runs every ```js block of features/NAME.md, in order, as one script.
feature() {
  local file="$SKILL/features/$2.md" tmp
  [[ -f "$file" ]] || die "no feature file $file"
  load "$1"
  tmp="$DIR/$2.js"
  awk '/^ *```js$/{on=1;next} /^ *```$/{on=0} on' "$file" >"$tmp"
  [[ -s "$tmp" ]] || die "no js blocks in $file"
  drive "$1" "$tmp" 2>&1 | tee "$DIR/evidence/$2.log"
  grep -q '^FEATURE PASSED$' "$DIR/evidence/$2.log" || die "$2 did not finish; see $DIR/evidence/$2.log"
}

stop() {
  load "$1"
  ego-browser nodejs <<JS || echo "NOTE: browser space not closed" >&2
const s = (await listTaskSpaces()).find((x) => x.name === "quickshare verify $RUN");
if (s) await (await useTaskSpace(s.name)).finish({ keep: [] });
JS
  if ours; then
    kill "$PID"
    for _ in $(seq 25); do kill -0 "$PID" 2>/dev/null || break; sleep 0.2; done
    kill -0 "$PID" 2>/dev/null && die "pid $PID still running"
  fi
  rm -rf "$DIR/cwd"; rm -f "$DIR"/*.js
  echo "stopped $RUN; evidence kept:"; ls "$DIR/evidence"
}

list() {
  local d
  for d in "$ROOT"/*/; do
    [[ -f "$d/pid" ]] || continue
    load "$(basename "$d")"
    if ours; then echo "$RUN running $BASE"; else echo "$RUN stopped"; fi
  done
}

cmd="${1:-}"; shift || true
case "$cmd" in
  launch|list) "$cmd" ;;
  doctor|stop) "$cmd" "${1:-}" ;;
  drive) drive "${1:-}" "${2:--}" ;;
  feature) feature "${1:-}" "${2:-}" ;;
  *) sed -n 2p "${BASH_SOURCE[0]}"; exit 2 ;;
esac
