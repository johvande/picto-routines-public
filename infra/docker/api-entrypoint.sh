#!/bin/sh
# Migrate, seed the fixture symbol set, then start the compiled API.
# No secrets are printed. Login links are printed by the API itself when
# PICTO_DEV_MAILBOX_PRINT_LINKS=1 (see docs/staging.md).
set -eu
cd /repo

echo 'picto-api: migrating'
node apps/api/dist/db/migrate-cli.js

if [ "${PICTO_STAGING_SEED_FIXTURE:-1}" != '0' ]; then
  echo 'picto-api: seeding fixture symbol set'
  TSX=''
  if [ -x /repo/node_modules/.bin/tsx ]; then
    TSX=/repo/node_modules/.bin/tsx
  elif [ -x /repo/packages/symbols/node_modules/.bin/tsx ]; then
    TSX=/repo/packages/symbols/node_modules/.bin/tsx
  elif [ -x /repo/apps/api/node_modules/.bin/tsx ]; then
    TSX=/repo/apps/api/node_modules/.bin/tsx
  else
    TSX=$(find /repo/node_modules/.pnpm -type f -path '*/tsx/dist/cli.mjs' 2>/dev/null | head -n 1 || true)
  fi
  if [ -z "$TSX" ]; then
    echo 'picto-api: tsx is not installed; cannot seed the fixture set' >&2
    exit 1
  fi
  if [ -x "$TSX" ]; then
    "$TSX" --conditions=development packages/symbols/src/cli/import.ts \
      --set fixture --version 1.0.0 --report-dir /tmp/picto-imports
  else
    node "$TSX" --conditions=development packages/symbols/src/cli/import.ts \
      --set fixture --version 1.0.0 --report-dir /tmp/picto-imports
  fi
fi

echo 'picto-api: starting'
exec node apps/api/dist/server.js
