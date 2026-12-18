#!/usr/bin/env bash
# Disposable Postgres for tests. Nothing here touches any other database.
# Usage: scripts/test-db.sh start|stop|url
set -euo pipefail
NAME=yankeeclaw-test-db; PORT=55432
case "${1:-url}" in
  start) docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=yankeeclaw_test -e POSTGRES_DB=yankeeclaw_test -p 127.0.0.1:$PORT:5432 postgres:17-alpine >/dev/null
         until docker exec "$NAME" pg_isready -U postgres -q; do sleep 0.5; done ;;
  stop)  docker stop "$NAME" >/dev/null ;;
  url)   echo "postgres://postgres:yankeeclaw_test@127.0.0.1:$PORT/yankeeclaw_test" ;;
  *) echo "usage: $0 start|stop|url" >&2; exit 2 ;;
esac
