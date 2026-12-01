#!/usr/bin/env bash
# Verifies every contract from the private testnet broadcast on Sourcify, including the libraries each Honk verifier
# links. Needs no API key; Etherscan does not list chain 46630. PrivatePairs compiles via IR, and the three contracts that import
# it (PrivateSpot, PrivateMarkets, ModuleRegistry) join that compilation, so those four verify under the `size` profile.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# CHAIN_ID=99801 RPC=https://testnet-rpc.elysium.kinetiq.xyz VERIFIER_URL=https://contracts.conduit.xyz verifies the Elysium deployment.
CHAIN_ID="${CHAIN_ID:-46630}"
RPC="${RPC:-https://rpc.testnet.chain.robinhood.com}"
RUN="$ROOT/contracts/broadcast/DeployPrivatePairs.s.sol/$CHAIN_ID/run-latest.json"
VERIFIER_ARGS=(--verifier sourcify)
[ -n "${VERIFIER_URL:-}" ] && VERIFIER_ARGS+=(--verifier-url "$VERIFIER_URL")
[ -f "$RUN" ] || { echo "no broadcast at $RUN"; exit 1; }
cd "$ROOT/contracts"
python3 -I - "$RUN" "$CHAIN_ID" <<'PY' | while IFS=$'\t' read -r address target profile libs; do
import json, sys
run = json.load(open(sys.argv[1]))
# `libraries` entries are file:Name:address, and the same library name exists once per verifier file.
libs = [l.split(":") for l in run.get("libraries", [])]
file_of = {a.lower(): f for f, _, a in libs}
oracle = json.load(open(f"deployments/privacy-{sys.argv[2]}.json"))["oracle"].lower()
for tx in run["transactions"]:
    if tx.get("transactionType") != "CREATE":
        continue
    addr = tx["contractAddress"]
    # forge leaves contractName empty for artifacts it can't match after a rebuild: the oracle adapter and the feeds.
    name = tx["contractName"] or ("OracleAdapter" if addr.lower() == oracle else "MockPriceFeed")
    # Contracts that both profiles compile (the feeds, the oracle adapter) are ambiguous to forge unless the profile is named.
    profile = "size" if name in ("PrivatePairs", "PrivateSpot", "PrivateMarkets", "ModuleRegistry") else "default"
    if addr.lower() in file_of:
        print(addr, f"{file_of[addr.lower()]}:{name}", profile, "", sep="\t")
    elif name.endswith("Verifier"):
        f = f"src/privacy/verifiers/{name}.sol"
        print(addr, f"{f}:{name}", profile, " ".join(f"{p}:{n}:{a}" for p, n, a in libs if p == f), sep="\t")
    elif name in ("PrivatePairs", "PrivateMarkets"):
        print(addr, name, profile, " ".join(f"{p}:{n}:{a}" for p, n, a in libs if n == "PairInputs"), sep="\t")
    else:
        print(addr, name, profile, "", sep="\t")
PY
  args=()
  for l in $libs; do args+=(--libraries "$l"); done
  [ "$profile" = "-" ] || args+=(--compilation-profile "$profile")
  echo "verifying $target at $address"
  forge verify-contract "$address" "$target" --chain "$CHAIN_ID" --rpc-url "$RPC" "${VERIFIER_ARGS[@]}" --guess-constructor-args ${args[@]+"${args[@]}"} --watch 2>&1 | tail -2 || echo "VERIFY FAILED: $target $address"
done
