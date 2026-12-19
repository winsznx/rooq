#!/usr/bin/env bash
# Run on the founder's Mac after install-release.sh. Copies each service's keys from the macOS Keychain into its own
# root-only env file on kordaen, caps the stack's CPU and memory, starts it, and routes its API host through the shared
# Caddy. Key values travel over stdin on SSH and are never printed or stored anywhere else.
#
#   infra/vps/start-on-kordaen.sh                       the Robinhood Chain testnet stack: /etc/rooq, rooq@*, api.rooq.trade
#   ROOQ_STACK=elysium infra/vps/start-on-kordaen.sh    the Elysium stack: /etc/rooq-elysium, rooq-elysium@*, elysium-api.rooq.trade
#   BASE_BUILDER_CODE=bc_... ROOQ_STACK=base infra/vps/start-on-kordaen.sh    the Base Sepolia stack, with Rooq's Builder Code
#
# Safe to run twice: env files are only filled if empty, and each Caddy route is only added once.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=services.sh
source "$ROOT/infra/vps/services.sh"
ETC="$ROOQ_ETC"
HOST="$ROOQ_API_HOST"

# Rooq's own wallets for the admin, label:address comma separated. Public, not secret. Set it before running, e.g.
#   ADMIN_OPERATORS="deployer:0x...,price-relay:0x..." infra/vps/start-on-kordaen.sh
ADMIN_OPERATORS="${ADMIN_OPERATORS:-}"
# Exact web app origins the services answer. Public, not secret.
ALLOWED_ORIGINS="${ALLOWED_ORIGINS:-$ROOQ_ALLOWED_ORIGINS_DEFAULT}"

# feedId:SYMBOL for each Coinbase-referenced feed, read from the deployment file the release was built from. The creatable
# market's feed (thirdFeedId) starts at the first perp's price, so it follows that perp, as it follows a Stock Token on 46630.
crypto_feeds() {
  python3 -I -c 'import json, sys
d = json.load(open(sys.argv[1]))
if int(d["chainId"]) != int(sys.argv[2]):
    sys.exit("%s is for chain %s, not %s" % (sys.argv[1], d["chainId"], sys.argv[2]))
ids, symbols = d.get("perpFeedIds") or [], d.get("perpSymbols") or []
if not ids or len(ids) != len(symbols):
    sys.exit("%s has no matching perpFeedIds and perpSymbols" % sys.argv[1])
pairs = ["%s:%s" % pair for pair in zip(ids, symbols)]
if d.get("thirdFeedId"):
    pairs.append("%s:%s" % (d["thirdFeedId"], symbols[0]))
print(",".join(pairs))' "$1" "$2"
}
RELAY_CRYPTO_FEEDS=""
if [ "$ROOQ_CRYPTO_PERPS" = 1 ]; then
  RELAY_CRYPTO_FEEDS="$(crypto_feeds "${ROOQ_DEPLOYMENT_FILE:-$ROOT/contracts/deployments/$ROOQ_DEPLOYMENT_NAME}" "$ROOQ_CHAIN_ID")"
fi

kc() { security find-generic-password -s "$1" -w; }
put() {
  if ssh kordaen "sudo grep -q '^$2=.' $ETC/$1.env"; then return 0; fi
  local value
  # A failed or empty lookup would write KEY= and start a service without its key.
  value="$(kc "$3")" && [ -n "$value" ] || { echo "Keychain item $3 is missing or empty" >&2; exit 1; }
  printf '%s=%s\n' "$2" "$value" | ssh kordaen "sudo tee -a $ETC/$1.env >/dev/null"
}
# A public value, not from the Keychain, filled the same way: only when the file has none yet.
put_public() {
  if ssh kordaen "sudo grep -q '^$2=.' $ETC/$1.env"; then return 0; fi
  [ -n "$3" ] || { echo "no value for $2" >&2; exit 1; }
  printf '%s=%s\n' "$2" "$3" | ssh kordaen "sudo tee -a $ETC/$1.env >/dev/null"
}

if ! ssh kordaen "sudo grep -q '^RPC_URL=.' $ETC/common.env"; then
  printf 'RPC_URL=%s\nROOQ_ALLOWED_ORIGINS=%s\nPROVER_THREADS=2\n' "$ROOQ_RPC_URL" "$ALLOWED_ORIGINS" |
    ssh kordaen "sudo tee -a $ETC/common.env >/dev/null"
fi
# A stack whose chain makes blocks slower than the 1-second default polls at its own pace.
if [ -n "${ROOQ_POLL_MS:-}" ]; then put_public common POLL_MS "$ROOQ_POLL_MS"; fi
# Base's Builder Code (ERC-8021) is public, set by hand from base.dev. Without it the Base services send unattributed.
if [ "$ROOQ_CHAIN_ID" = 84532 ]; then
  if [ -n "${BASE_BUILDER_CODE:-}" ]; then
    put_public common BASE_BUILDER_CODE "$BASE_BUILDER_CODE"
  else
    echo "BASE_BUILDER_CODE is empty, so the Base services send without Rooq's Builder Code until it is set" >&2
  fi
fi
put relayer RELAYER_TX_KEY rooq-private-gas-relayer
put relayer RELAYER_FEE_SEED rooq-private-relayer-fee
put relayer RELAYER_SERVICE_TOKEN rooq-private-relayer-service-token
put queue QUEUE_TX_KEY rooq-private-gas-queue
put coordinator COORDINATOR_SK rooq-private-coordinator
put coordinator COORDINATOR_TX_KEY rooq-private-gas-coordinator
for w in a b; do
  put "risk-$w" RISK_SK "rooq-private-risk-$w"
  put "risk-$w" RISK_TX_KEY "rooq-private-gas-risk-$w"
  put "risk-$w" RISK_REWARD_SEED "rooq-private-reward-$w"
done
put maker MAKER_SEED rooq-private-maker-seed
put maker MAKER_RELAYER_TOKEN rooq-private-relayer-service-token
# The relayer listens on the Docker bridge here, not loopback, and the maker refuses to send its token over plain http
# off loopback, so it reaches the relayer through Caddy.
if ! ssh kordaen "sudo grep -q '^MAKER_RELAYER_URL=.' $ETC/maker.env"; then
  printf 'MAKER_RELAYER_URL=https://%s\n' "$HOST" | ssh kordaen "sudo tee -a $ETC/maker.env >/dev/null"
fi
put price-relay PRICE_RELAY_TX_KEY rooq-private-gas-price-relay
if [ -n "$RELAY_CRYPTO_FEEDS" ]; then put_public price-relay RELAY_CRYPTO_FEEDS "$RELAY_CRYPTO_FEEDS"; fi
put analytics ADMIN_API_TOKEN rooq-private-admin-token
if ! ssh kordaen "sudo grep -q '^ADMIN_OPERATORS=.' $ETC/analytics.env"; then
  if [ -n "$ADMIN_OPERATORS" ]; then
    printf 'ADMIN_OPERATORS=%s\n' "$ADMIN_OPERATORS" | ssh kordaen "sudo tee -a $ETC/analytics.env >/dev/null"
  else
    echo "ADMIN_OPERATORS is empty, so the admin counts Rooq's own wallets as public wallets until it is set" >&2
  fi
fi

# Everything the remote half needs, as plain words: unit and host names, ports, caps. No key goes through here.
REMOTE_ENV="STACK='$ROOQ_STACK' UNIT='$ROOQ_UNIT' HOST='$HOST' BASE='$ROOQ_BASE_PORT' TOKEN_SLICE='$ROOQ_TOKEN_SLICE'"
REMOTE_ENV+=" SLICE_CPU='$ROOQ_SLICE_CPU' SLICE_MEMORY='$ROOQ_SLICE_MEMORY' SERVICES='${ROOQ_DEFAULT_SERVICES[*]}'"
ssh kordaen "$REMOTE_ENV bash -s" <<'REMOTE'
set -euo pipefail
READ="172.18.0.1:$BASE"
RELAYER="172.18.0.1:$((BASE + 1))"
ANALYTICS="172.18.0.1:$((BASE + 8))"
if [ -z "$STACK" ]; then
  SLICE_DESCRIPTION="Rooq private services, capped so proving leaves room for the other projects on this host"
else
  SLICE_DESCRIPTION="Rooq $STACK private services, inside rooq.slice so every Rooq stack shares one cap"
fi
sudo tee "/etc/systemd/system/$UNIT.slice" >/dev/null <<E
[Unit]
Description=$SLICE_DESCRIPTION
[Slice]
CPUQuota=$SLICE_CPU
MemoryMax=$SLICE_MEMORY
E
sudo install -d "/etc/systemd/system/$UNIT@.service.d" "/etc/systemd/system/$UNIT@read-api.service.d" "/etc/systemd/system/$UNIT@relayer.service.d" \
  "/etc/systemd/system/$UNIT@analytics.service.d"
sudo tee "/etc/systemd/system/$UNIT@.service.d/limits.conf" >/dev/null <<E
[Service]
Slice=$UNIT.slice
CPUQuota=200%
MemoryMax=2G
E
# The shared Caddy runs in Docker, so these listen on the Docker bridge address instead of loopback.
for s in read-api relayer analytics; do
  sudo tee "/etc/systemd/system/$UNIT@$s.service.d/bind.conf" >/dev/null <<E
[Service]
Environment=BIND_HOST=172.18.0.1
E
done
# The analytics index must survive restarts and releases, which CacheDirectory doesn't promise.
sudo tee "/etc/systemd/system/$UNIT@analytics.service.d/state.conf" >/dev/null <<E
[Service]
StateDirectory=$UNIT/analytics
Environment=ANALYTICS_DB_PATH=/var/lib/$UNIT/analytics/analytics.db
E
# The admin's service probes default to loopback; read-api and the relayer only listen on the bridge address above.
sudo tee "/etc/systemd/system/$UNIT@analytics.service.d/health.conf" >/dev/null <<E
[Service]
Environment=ANALYTICS_HEALTH_URLS=read-api=http://$READ,relayer=http://$RELAYER
E
# Every service here shares one IP against the public testnet RPC, so analytics stays slow enough to never crowd them out.
# A full rebuild should be backfilled elsewhere and its database copied in; this pacing only covers catching up.
sudo tee "/etc/systemd/system/$UNIT@analytics.service.d/pace.conf" >/dev/null <<E
[Service]
Environment=ANALYTICS_RPC_CONCURRENCY=1
Environment=ANALYTICS_INDEX_INTERVAL_MS=30000
Environment=ANALYTICS_TICK_BUDGET_MS=5000
Environment=ANALYTICS_LOG_RANGE_BLOCKS=50000
E
# The ROOQ token slice reads Robinhood Chain mainnet, a different RPC host from the testnet services. One stack runs it.
if [ "$TOKEN_SLICE" = 1 ]; then
  sudo tee "/etc/systemd/system/$UNIT@analytics.service.d/token.conf" >/dev/null <<E
[Service]
Environment=ROOQ_TOKEN_RPC_URL=https://rpc.mainnet.chain.robinhood.com
E
fi
sudo systemctl daemon-reload
units=()
for s in $SERVICES; do units+=("$UNIT@$s"); done
sudo systemctl restart "${units[@]}"

C=/home/ubuntu/blindcount/infra/compose/Caddyfile
[ -e "/home/ubuntu/Caddyfile.before-$UNIT" ] || sudo cp -p "$C" "/home/ubuntu/Caddyfile.before-$UNIT"
# Matched as the site's opening line, so one stack's host never counts as another's (api.rooq.trade is inside
# elysium-api.rooq.trade as plain text).
if ! grep -q "^${HOST//./\\.} [{]" "$C"; then
  sudo tee -a "$C" >/dev/null <<E

$HOST {
	request_body {
		max_size 1MB
	}
	@relayer path /v1/relay/* /v1/jobs/* /v1/relayer
	reverse_proxy @relayer $RELAYER
	@analytics path /v1/pv /v1/admin/* /v1/competition/*
	reverse_proxy @analytics $ANALYTICS
	reverse_proxy $READ
}
E
elif [ -z "$STACK" ] && ! grep -q '@analytics path' "$C"; then
  # A block added before the analytics service gets its route ahead of the read-api fallthrough. tee rewrites the file in
  # place, because replacing it would swap the inode out from under Caddy's bind mount. Only the first stack's block
  # predates analytics.
  updated="$(awk '
    /^api\.rooq\.trade [{]/ { inblock = 1 }
    inblock && /^[[:blank:]]*reverse_proxy 172\.18\.0\.1:8710$/ { print "\t@analytics path /v1/pv /v1/admin/*"; print "\treverse_proxy @analytics 172.18.0.1:8718" }
    { print }
    inblock && /^}/ { inblock = 0 }
  ' "$C")"
  printf '%s\n' "$updated" | sudo tee "$C" >/dev/null
  grep -q '@analytics path' "$C" || { echo "could not add the analytics route to $C" >&2; exit 1; }
fi
docker exec compose-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -1
docker exec compose-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile 2>&1 | tail -1
sleep 20
systemctl list-units "$UNIT@*" --no-legend --plain | awk '{print $1,$3,$4}'
REMOTE

echo "api: $(curl -s -o /dev/null -w '%{http_code}' --max-time 25 "https://$HOST/v1/deployment")"
