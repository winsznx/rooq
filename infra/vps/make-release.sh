#!/usr/bin/env bash
# Builds the release tarball for a VPS: service source, compiled contract ABIs and circuits, and the deployment file. No
# keys or env files go in it. Run from any machine with `forge build` and `zk/circuits/build.sh` already done.
#
#   infra/vps/make-release.sh [output.tar.gz]
#   ROOQ_DEPLOYMENT_FILE=path infra/vps/make-release.sh    use a deployment file other than contracts/deployments/privacy-46630.json
#   ROOQ_STACK=elysium infra/vps/make-release.sh           the Elysium stack: contracts/deployments/privacy-99801.json
#   ROOQ_STACK=base infra/vps/make-release.sh              the Base Sepolia stack: contracts/deployments/privacy-84532.json
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=services.sh
source "$ROOT/infra/vps/services.sh"
OUT="${1:-$ROOT/dist/$ROOQ_UNIT-private-$(date -u +%Y%m%dT%H%M%SZ).tar.gz}"
DEPLOYMENT="${ROOQ_DEPLOYMENT_FILE:-$ROOT/contracts/deployments/$ROOQ_DEPLOYMENT_NAME}"
ARTIFACTS=(PrivatePairs PrivateSpot PrivateMarkets OracleAdapter AppendVerifier SpendVerifier LockVerifier OpenPairVerifier LiquidateVerifier ReleaseVerifier FundingEpochVerifier ClosePairVerifier ExitRequestVerifier PairUpdateVerifier RedeemClaimVerifier InsuranceSweepVerifier SweepProtocolVerifier KeyPopVerifier)

python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); sys.exit(0 if int(d["chainId"]) == int(sys.argv[2]) and d.get("marketMap") else "deployment file is not a %s private deployment with its markets" % sys.argv[2])' "$DEPLOYMENT" "$ROOQ_CHAIN_ID"
for a in "${ARTIFACTS[@]}"; do
  [ -f "$ROOT/contracts/out/$a.sol/$a.json" ] || { echo "missing contracts/out/$a.sol/$a.json; run forge build"; exit 1; }
done
[ -f "$ROOT/zk/circuits/target/lock.json" ] || { echo "missing zk/circuits/target; run zk/circuits/build.sh"; exit 1; }

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
NAME="$(basename "$OUT" .tar.gz)"
DEST="$STAGE/$NAME"
mkdir -p "$DEST/contracts/deployments" "$DEST/zk/circuits/target" "$DEST/apps" "$DEST/packages" "$DEST/infra"
for f in package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json; do cp "$ROOT/$f" "$DEST/"; done
for a in "${ARTIFACTS[@]}"; do
  mkdir -p "$DEST/contracts/out/$a.sol"
  cp "$ROOT/contracts/out/$a.sol/$a.json" "$DEST/contracts/out/$a.sol/"
done
cp "$DEPLOYMENT" "$DEST/contracts/deployments/$ROOQ_DEPLOYMENT_NAME"
cp "$ROOT"/zk/circuits/target/*.json "$DEST/zk/circuits/target/"
for d in apps/private-services packages/config packages/private-sdk infra/vps; do
  rsync -a --exclude node_modules --exclude dist --exclude .turbo "$ROOT/$d/" "$DEST/$d/"
done
mkdir -p "$(dirname "$OUT")"
COPYFILE_DISABLE=1 tar --no-xattrs -C "$STAGE" -czf "$OUT" "$NAME"
echo "$OUT"
