#!/usr/bin/env bash
# Prints every Rooq service of one stack on this host and exits non-zero if any is down, degraded or blocked. ROOQ_STACK picks
# the stack (services.sh): rooq-health checks the Robinhood Chain testnet stack, rooq-<stack>-health a named one.
set -euo pipefail
HERE="$(dirname "$(readlink -f "$0")")"
# shellcheck source=services.sh
source "$HERE/services.sh"
export ROOQ_UNIT PRIVATE_BASE_PORT="${PRIVATE_BASE_PORT:-$ROOQ_BASE_PORT}"
exec "$ROOQ_PREFIX/tools/bin/bun" run "$HERE/healthcheck.ts" "$@"
