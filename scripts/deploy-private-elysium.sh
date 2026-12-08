#!/usr/bin/env bash
# Kept for the runbooks: the Elysium deploy is scripts/deploy-private-chain.sh with the elysium profile.
exec "$(dirname "$0")/deploy-private-chain.sh" elysium "$@"
