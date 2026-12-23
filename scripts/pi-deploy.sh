#!/bin/bash
# Deploys the checked-out commit on the Pi. Run by the post-receive hook that
# scripts/pi-setup.sh installs; can also be run by hand.
#
# The running app is never touched while the new version installs and builds: that
# happens in a folder next to the checkout. Only a finished build is moved in, and if it
# doesn't answer, the previous one is moved back.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$APP_DIR-build"       # the version being built
PREV_DIR="$APP_DIR-previous"     # the version before this one, for the rollback
URL="${DEPLOY_CHECK_URL:-http://127.0.0.1:3000}"
CHECK_SECONDS="${DEPLOY_CHECK_SECONDS:-60}"

# The laptop may disconnect mid-deploy; printing must not be what stops it.
say() { echo "==> $*" || true; }

# 9>&-: a PM2 daemon started here must not keep holding the deploy lock.
reload() { (cd "$APP_DIR" && pm2 startOrReload ecosystem.config.cjs --update-env 9>&-); }

# The page shell, and a route that needs the database (a native module).
answers() {
  local deadline=$((SECONDS + CHECK_SECONDS)) path code
  for path in / /api/events; do
    while :; do
      code="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$URL$path" || true)"
      [ "$code" = 200 ] && break
      [ "$SECONDS" -ge "$deadline" ] && { say "$path answered $code"; return 1; }
      sleep 0.5
    done
  done
}

# Moves are renames on one disk, so the swap takes milliseconds.
swap_in() { # from, to-keep-the-current-one
  mkdir -p "$2"
  local d
  for d in .next node_modules; do
    if [ -e "$APP_DIR/$d" ]; then mv "$APP_DIR/$d" "$2/$d"; fi
    mv "$1/$d" "$APP_DIR/$d"
  done
}

# In a function so bash has read all of it before a later push can change this file.
main() {
  exec 9>"$APP_DIR-deploy.lock"
  flock -n 9 || { say "Another deploy is running; waiting for it"; flock 9; }

  local commit
  commit="$(git -C "$APP_DIR" rev-parse HEAD)"
  say "Preparing ${commit:0:7} (the app keeps running)"
  rm -rf "$BUILD_DIR"
  mkdir -p "$BUILD_DIR"
  git -C "$APP_DIR" archive "$commit" | tar -x -C "$BUILD_DIR"
  # NEXT_PUBLIC_* values are compiled in.
  if [ -f "$APP_DIR/.env.local" ]; then ln -s "$APP_DIR/.env.local" "$BUILD_DIR/.env.local"; fi

  cd "$BUILD_DIR"
  say "Installing dependencies (incl. dev: the build needs tailwind/postcss/typescript)"
  npm ci --no-audit --no-fund
  say "Building"
  NODE_OPTIONS=--max-old-space-size=1536 npm run build
  say "Pruning dev dependencies"
  npm prune --omit=dev --no-audit --no-fund
  # The build notes where it was made; it runs from the checkout.
  sed -i.bak "s#$BUILD_DIR#$APP_DIR#g" .next/required-server-files.js*
  rm -f .next/required-server-files.js*.bak
  cd "$APP_DIR"

  trap '' HUP PIPE INT TERM # from here on, finish
  say "Switching to the new version"
  rm -rf "$PREV_DIR"
  swap_in "$BUILD_DIR" "$PREV_DIR"
  reload || true
  if answers; then
    pm2 save || true
    rm -rf "$BUILD_DIR"
    say "Done: ${commit:0:7} is live"
    return 0
  fi

  if [ ! -d "$PREV_DIR/.next" ]; then
    say "FAILED: the app doesn't answer, and there is no previous version to go back to"
    return 1
  fi
  say "The new version doesn't answer; going back to the previous one"
  swap_in "$PREV_DIR" "$BUILD_DIR/failed"
  reload || true
  if answers; then
    say "FAILED: ${commit:0:7} was not deployed, the previous version is running again"
  else
    say "FAILED: the previous version doesn't answer either; see: pm2 logs jarvis"
  fi
  return 1
}

main "$@"
exit
