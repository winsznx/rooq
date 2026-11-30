#!/usr/bin/env bash
# ExecStart of the stack's template unit. systemd has already loaded the env files; this only picks the entry point. A named
# stack's unit sets ROOQ_STACK, which picks that stack's own pinned Bun.
set -euo pipefail
# shellcheck source=services.sh
source "$(dirname "$0")/services.sh"
case "${1:?service name required}" in
  read-api|relayer|queue|coordinator|maker|price-relay|analytics) entry="$1" ;;
  risk-a) entry=risk; export RISK_ID=A ;;
  risk-b) entry=risk; export RISK_ID=B ;;
  *) echo "unknown service $1" >&2; exit 64 ;;
esac
exec "$ROOQ_PREFIX/tools/bin/bun" run "src/services/$entry.ts"
