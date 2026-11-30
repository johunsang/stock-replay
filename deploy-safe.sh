#!/bin/sh
set -eu
cd "$(dirname "$0")"
[ "${ALLOW:-}" = stock-replay-lab ] || { echo "ALLOW=stock-replay-lab 을 지정하세요."; exit 1; }
node --test test.mjs
exec wrangler deploy --config wrangler.jsonc
