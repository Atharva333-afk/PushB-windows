#!/bin/bash
# the setup itself is src/start.ts now, so it runs on Windows too

export PUSHB_FROM=${PUSHB_FROM:-$PWD}

cd "$(dirname "$0")/.."

if ! command -v node > /dev/null; then
  echo "PushB needs node. Get it from https://nodejs.org (or run: brew install node)"
  exit 1
fi
[ -x node_modules/.bin/tsx ] || npm install || exit 1

exec node --disable-warning=ExperimentalWarning --import tsx src/start.ts "$@"
