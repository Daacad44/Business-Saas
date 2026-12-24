#!/bin/sh
# API container start: apply pending database migrations, then start the API.
#
# `prisma migrate deploy` only applies migrations that are not in
# _prisma_migrations yet, and takes a Postgres advisory lock, so it is safe
# on every restart and with several replicas starting together. A failed
# migration stops the container instead of starting an API whose tables are
# missing. Set MIGRATE_ON_START=false to run migrations some other way.
set -e

if [ "${MIGRATE_ON_START:-true}" = "true" ]; then
  echo "Applying database migrations..."
  (cd /app/packages/database && node_modules/.bin/prisma migrate deploy --schema ../../prisma/schema.prisma)
fi

exec node --import tsx dist/server.js
