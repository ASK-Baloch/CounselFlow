#!/usr/bin/env bash
# Render start command for the gateway service (render.yaml): the API and the job worker run as two
# processes in one free web service (Phase 2 plan D10; ADR-009). Render free has no background
# workers, and the worker keeps its own entrypoint so it can move to one later unchanged.
#
# If either process exits, the other is stopped and the script exits non-zero, so Render restarts
# the whole service instead of running an API without a worker (or the reverse) unnoticed.
# SIGTERM from Render (deploys, restarts) is forwarded so both shut down cleanly: the API closes
# its server and the worker stops after its current job (an unfinished job's lease expires and
# it is retried, ADR-009).
set -u
cd "$(dirname "$0")/.."

node dist/worker.js &
worker=$!
node dist/server.js &
server=$!

stop() {
  kill -TERM "$worker" "$server" 2>/dev/null
}
trap 'stop; wait; exit 0' TERM INT

wait -n
status=$?
echo "render-start: a process exited (status ${status}); stopping the other" >&2
stop
wait
exit $((status == 0 ? 1 : status))
