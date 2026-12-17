#!/usr/bin/env bash
# Deploys Rooq's private perps to a testnet with no canonical stablecoin or market assets: Elysium (99801), BNB Chain testnet
# (97) or Base Sepolia (84532). Safe v1.4.1 where the chain lacks Safe's own deployment, the 48h timelock with the 2-of-3 and 1-of-3 Safes, test
# tokens, then the private pairs: one perps market per symbol below, priced at deploy time from Hyperliquid's validator oracle
# (the price relay keeps reading it after). Each step writes a file under contracts/deployments and is skipped once its file
# exists and the contract it names has code on chain, so a failed run resumes where it stopped. forge writes its output file
# during simulation, before broadcasting, so a file alone never counts as done.
# Keys come only from the macOS Keychain into this process's environment; the same items as scripts/deploy-private-testnet.sh.
#
#   scripts/deploy-private-chain.sh <elysium|bnb|base>          simulate the next step against the chain, no transactions
#   scripts/deploy-private-chain.sh <elysium|bnb|base> --broadcast
#   CHAIN_RPC=http://127.0.0.1:8599 OUT_SUFFIX=.dryrun scripts/deploy-private-chain.sh bnb --broadcast    against a local fork
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NETWORK="${1:-}"
shift || true
# Markets and their risk tier. A suits $1k-$100k (0.5 per pair), B suits $10-$1k (10 per pair); the pair-size check in
# DeployPrivatePairs refuses a price that doesn't fit its tier.
case "$NETWORK" in
  elysium)
    CHAIN_ID=99801; GAS=HYPE; GAS_MULTIPLIER=130; DEFAULT_RPC="https://testnet-rpc.elysium.kinetiq.xyz"; RPC="${CHAIN_RPC:-${ELYSIUM_RPC:-$DEFAULT_RPC}}"
    SYMBOLS="BTC,ETH,PAXG,HYPE,SOL,ZEC,BNB,AAVE,TAO,LTC,VVV"; TIERS="A,A,A,B,B,B,B,B,B,B,B" ;;
  bnb)
    # forge sets each transaction's gas limit from its own simulation, priced by the project's evm_version (cancun). BNB
    # testnet prices the proof verifiers' precompiles higher (one key_pop verify: 2.2M simulated, 3.46M on chain), so 130%
    # runs the key proofs out of gas. 160% covers them and keeps the largest creation (PrivatePairs, 8.7M simulated) under
    # the 2^24 gas a transaction may use there.
    CHAIN_ID=97; GAS=tBNB; GAS_MULTIPLIER=160; DEFAULT_RPC="https://bsc-testnet-rpc.publicnode.com"; RPC="${CHAIN_RPC:-$DEFAULT_RPC}"
    SYMBOLS="BNB,BTC,ETH,SOL,HYPE,PAXG,ZEC,AAVE,TAO,LTC,VVV"; TIERS="B,A,A,B,B,A,B,B,B,B,B" ;;
  base)
    # Base enforces the same 2^24 per-transaction cap (EIP-7825, Azul) and the MODEXP repricing (EIP-7883) the verifiers'
    # field inversions pay for: one key_pop verify cost 3.31M against Base Sepolia (eth_call with the code overridden,
    # Dec 17) and 2.21M in forge's cancun simulation. 170% covers that with room and keeps PrivatePairs (8.7M simulated)
    # at 14.8M, under the cap. The official endpoint, not a public mirror: those can accept a send and drop it.
    CHAIN_ID=84532; GAS=ETH; GAS_MULTIPLIER=170; DEFAULT_RPC="https://sepolia.base.org"; RPC="${CHAIN_RPC:-$DEFAULT_RPC}"
    SYMBOLS="BTC,ETH,SOL,COIN,TSLA,NVDA,AAPL,HOOD,CRCL,GOLD,CL,SP500"; TIERS="A,A,B,B,B,B,B,B,B,A,B,A" ;;
  *) echo "usage: scripts/deploy-private-chain.sh <elysium|bnb|base> [--broadcast]"; exit 1 ;;
esac
# Stocks, gold, oil and the S&P 500 are priced by Hyperliquid's xyz dex (xyz:TSLA and so on); everything else by its main dex.
XYZ_SYMBOLS="COIN,TSLA,NVDA,AAPL,HOOD,CRCL,GOLD,CL,SP500"
SUFFIX="${OUT_SUFFIX:-}"
BROADCAST=()
[ "${1:-}" = "--broadcast" ] && BROADCAST=(--broadcast --slow)
# A fork reports the real chain id too, so without a suffix it would overwrite the real deployment records.
if [ "$RPC" != "$DEFAULT_RPC" ] && [ -z "$SUFFIX" ] && [ ${#BROADCAST[@]} -gt 0 ]; then
  echo "CHAIN_RPC is not the public endpoint: set OUT_SUFFIX (for example .dryrun) so the real records stay untouched"; exit 1
fi

keychain() { security find-generic-password -s "$1" -w; }
curl -s -o /dev/null --retry 30 --retry-connrefused --retry-delay 1 -H 'content-type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' "$RPC" || true
[ "$(cast chain-id --rpc-url "$RPC")" = "$CHAIN_ID" ] || { echo "RPC is not chain $CHAIN_ID"; exit 1; }

export DEPLOYER_PRIVATE_KEY; DEPLOYER_PRIVATE_KEY="$(keychain rooq-testnet-46630-deployer)"
deployer="$(cast wallet address --private-key "$DEPLOYER_PRIVATE_KEY")"
echo "deployer $deployer balance $(cast balance "$deployer" --rpc-url "$RPC" --ether) $GAS"
cd "$ROOT/contracts"
json() { python3 -I -c 'import json,sys; v=json.load(open(sys.argv[1]))[sys.argv[2]]; print(",".join(v) if isinstance(v, list) else v)' "$1" "$2"; }
run() { forge script "$1" --rpc-url "$RPC" --gas-estimate-multiplier "$GAS_MULTIPLIER" ${BROADCAST[@]+"${BROADCAST[@]}"} 2>&1 | tail -"${2:-14}"; }
# No file means not deployed. A file without the key, or an RPC that can't answer, stops the run: guessing either way could
# skip a step that isn't on chain or report a deployment that doesn't exist.
has_code() {
  local addr size
  [ -f "$1" ] || return 1
  addr="$(json "$1" "$2")" || { echo "$1 has no $2" >&2; exit 1; }
  size="$(cast codesize "$addr" --rpc-url "$RPC")" || { echo "could not read code at $addr" >&2; exit 1; }
  [ "$size" != "0" ]
}
# Without --broadcast a step's output goes to a .dryrun.json file next to it (inside the forge write permission, ignored by
# git) and the run stops there: later steps need addresses that don't exist yet.
out() { [ ${#BROADCAST[@]} -eq 0 ] && echo "${1%.json}.dryrun.json" || echo "$1"; }
has_all() { local f="$1"; shift; for k in "$@"; do has_code "$f" "$k" || return 1; done; }
export PERP_SYMBOLS="$SYMBOLS"
stop_if_simulating() { [ ${#BROADCAST[@]} -eq 0 ] && { echo "simulation only: stopped before $1, which needs the step above on chain. Pass --broadcast."; exit 0; }; return 0; }

# 1. Safe v1.4.1 at its CREATE2 addresses, code hashes pinned in script/SafeV141.sol, unless the chain has Safe's own
#    deployment (BNB testnet and Base Sepolia do). Governance checks the code hashes either way.
SAFE_L2=0x29fcB43b46531BcA003ddC8FCB67FFE91900C762
if [ "$(cast codesize "$SAFE_L2" --rpc-url "$RPC")" = "0" ]; then
  run script/DeploySafeV141.s.sol 6
fi

# 2. Governance, owned by the same three Safe signers as 46630.
GOVERNANCE="deployments/governance-${CHAIN_ID}${SUFFIX}.json"
if ! has_code "$GOVERNANCE" timelock; then
  SAFE_OWNERS="$(json deployments/governance-46630.json safeOwners)" GOVERNANCE_OUT="$(out "$GOVERNANCE")" run script/DeployGovernance.s.sol 6
  stop_if_simulating "the test tokens"
  has_code "$GOVERNANCE" timelock || { echo "governance broadcast did not land"; exit 1; }
fi

# 3. Test USDC and the zero-supply market reference tokens.
TOKENS="deployments/tokens-${CHAIN_ID}${SUFFIX}.json"
# Done only when all four exist: a broadcast that died after tUSDC would otherwise send markets codeless base tokens.
IFS=, read -r -a SYMBOL_LIST <<< "$SYMBOLS"
if ! has_all "$TOKENS" collateral "${SYMBOL_LIST[@]}"; then
  TOKENS_OUT="$(out "$TOKENS")" run script/DeployTestTokens.s.sol 8
  stop_if_simulating "the private pairs"
  has_all "$TOKENS" collateral "${SYMBOL_LIST[@]}" || { echo "token broadcast did not land"; exit 1; }
fi

# 4. Private pairs. The registry is the last contract the run creates: with it on chain the step is done; with the pool on
#    chain but no registry, the deployment is partial and needs a person, never an automatic second stack.
PRIVATE_RECORD="./deployments/privacy-${CHAIN_ID}${SUFFIX}.json"
# The committed record is the only memory of the live stack. If it's missing from a checkout that tracks it, deploying would
# create a second stack beside the first.
if [ ! -f "$PRIVATE_RECORD" ] && git -C "$ROOT" cat-file -e "HEAD:contracts/${PRIVATE_RECORD#./}" 2>/dev/null; then
  echo "$PRIVATE_RECORD is in git but missing here; restore it (git checkout -- contracts/${PRIVATE_RECORD#./}) instead of deploying again"; exit 1
fi
if has_code "$PRIVATE_RECORD" registry; then
  echo "private pairs already deployed: pool $(json "$PRIVATE_RECORD" pool)"
  exit 0
fi
if has_code "$PRIVATE_RECORD" pool; then
  echo "partial private pairs deployment in $PRIVATE_RECORD (pool has code, registry doesn't); inspect it before rerunning"
  exit 1
fi
eval "$(cd "$ROOT/e2e" && COORDINATOR_SK="$(keychain rooq-private-coordinator)" RISK_A_SK="$(keychain rooq-private-risk-a)" RISK_B_SK="$(keychain rooq-private-risk-b)" FEE_SEED="$(keychain rooq-private-fee)" bun run private/print-public-keys.ts 2>/dev/null)"
: "${COORDINATOR_X:?could not derive public keys}" "${RISK_A_X:?}" "${RISK_B_X:?}" "${FEE_AUTH:?}"
export COORDINATOR_X COORDINATOR_Y RISK_A_X RISK_A_Y RISK_B_X RISK_B_Y FEE_AUTH FEE_X FEE_Y
export TIMELOCK GUARDIAN_SAFE VETO_SAFE SAFE_OWNERS
TIMELOCK="$(json "$GOVERNANCE" timelock)" GUARDIAN_SAFE="$(json "$GOVERNANCE" safe)" VETO_SAFE="$(json "$GOVERNANCE" vetoSafe)" SAFE_OWNERS="$(json "$GOVERNANCE" safeOwners)"
export PRIVACY_RELAY_OPERATOR; PRIVACY_RELAY_OPERATOR="$(cast wallet address --private-key "$(keychain rooq-private-gas-price-relay)")"
export PRIVACY_ASSET PRIVACY_PERP_TOKENS PRIVACY_PERP_SYMBOLS PRIVACY_PERP_TIERS PRIVACY_PERP_PRICES_8 PRIVACY_TIER_COUNT PRIVACY_OUT PRIVACY_POP_DIR
PRIVACY_ASSET="$(json "$TOKENS" collateral)"
PRIVACY_PERP_TOKENS="$(for s in "${SYMBOL_LIST[@]}"; do json "$TOKENS" "$s"; done | paste -sd, -)"
PRIVACY_PERP_SYMBOLS="$SYMBOLS"
PRIVACY_PERP_TIERS="$TIERS"
# Hyperliquid's mainnet validator oracle at deploy time, 8 decimals (testnet prices are not maintained). One fetch per dex,
# the main one and xyz, the same two the price relay reads; a missing symbol, a zero price or an oracle more than 2% from mark
# stops the deployment rather than guessing.
hyperliquid() { curl -fsS -m 10 https://api.hyperliquid.xyz/info -H 'content-type: application/json' -d "$1"; }
PRIVACY_PERP_PRICES_8="$(python3 -I -c 'import json, sys
from decimal import Decimal
xyz_symbols = set(sys.argv[2].split(","))
ctx = {}
for dump in sys.argv[3:]:
    meta, ctxs = json.loads(dump)
    ctx.update({a["name"]: ctxs[i] for i, a in enumerate(meta["universe"]) if not a.get("isDelisted")})
out = []
for s in sys.argv[1].split(","):
    c = ctx["xyz:" + s if s in xyz_symbols else s]
    o, m = Decimal(c["oraclePx"]), Decimal(c["markPx"])
    assert o > 0 and abs(o - m) / o <= Decimal("0.02"), s
    out.append(str(int(o * 10**8)))
print(",".join(out))' "$SYMBOLS" "$XYZ_SYMBOLS" "$(hyperliquid '{"type":"metaAndAssetCtxs"}')" "$(hyperliquid '{"type":"metaAndAssetCtxs","dex":"xyz"}')")"
echo "start prices (8 decimals): $PRIVACY_PERP_PRICES_8"
# Only the first two tiers of config/risk-testnet.json (A major crypto, B liquid smaller asset), so indices match 46630.
# C and S (stock tokens) wait for the MC1 release.
PRIVACY_TIER_COUNT=2
PRIVACY_OUT="$(out "$PRIVATE_RECORD")"
PRIVACY_POP_DIR="deployments/key-pop-${CHAIN_ID}${SUFFIX}"

# Genesis key holders prove possession against the custody address this run creates (see deploy-private-testnet.sh); nothing
# else may be sent from the deployer between the prediction and the broadcast.
DEPLOYMENT_ID="$(forge script script/DeployPrivatePairs.s.sol --rpc-url "$RPC" --sig 'predictCustody()' 2>&1 | awk '/deploymentId/ {print $2}' | tail -1)"
: "${DEPLOYMENT_ID:?could not predict the custody address}"
rm -rf "$PRIVACY_POP_DIR"
(cd "$ROOT/apps/private-services" && COORDINATOR_SK="$(keychain rooq-private-coordinator)" RISK_A_SK="$(keychain rooq-private-risk-a)" RISK_B_SK="$(keychain rooq-private-risk-b)" FEE_SEED="$(keychain rooq-private-fee)" \
  bun run src/key-pop.ts --deployment "$DEPLOYMENT_ID" --epoch 0 --out "$ROOT/contracts/$PRIVACY_POP_DIR")
run script/DeployPrivatePairs.s.sol 14
[ ${#BROADCAST[@]} -eq 0 ] && { echo "simulation only; pass --broadcast to deploy"; exit 0; }
has_all "$PRIVACY_OUT" pool spot markets registry || { echo "private pairs broadcast did not land in full"; exit 1; }
python3 -I - "$PRIVACY_OUT" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
print("pool", d["pool"], "spot", d["spot"], "deploymentId", d["deploymentId"], "asset", d["asset"])
print("NEXT_PUBLIC_PRIVATE_MARKET_MAP=" + d["marketMap"])
print("NEXT_PUBLIC_PRIVATE_POOL_MAP=" + d["poolMap"])
PY
