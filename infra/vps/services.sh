# Shared by the VPS scripts. The order is the port order: each service's port is the stack's base port plus its index.
ROOQ_SERVICES=(read-api relayer queue coordinator risk-a risk-b maker price-relay analytics)
# The maker needs MAKER_TERMS and a funded shielded wallet, so it is enabled by hand once those exist.
ROOQ_DEFAULT_SERVICES=(read-api relayer queue coordinator risk-a risk-b price-relay analytics)

# ROOQ_STACK picks which copy of the services a script acts on. Unset is the Robinhood Chain testnet stack, the one that has
# always run here. A named stack is a second, independent copy for another chain: its own units, env dir, install prefix,
# cache and state dirs, ports and API host, so installing or restarting one never touches the other.
ROOQ_STACK="${ROOQ_STACK:-}"
# Every site also answers on rooq.space while Google reviews rooq.trade (Dec 4, 2026). Drop those origins once it clears.
case "$ROOQ_STACK" in
  "")
    ROOQ_UNIT=rooq
    ROOQ_DESCRIPTION="Rooq private service"
    ROOQ_ENV_ID=testnet
    ROOQ_CHAIN_ID=46630
    ROOQ_BASE_PORT=8710
    ROOQ_API_HOST=api.rooq.trade
    ROOQ_RPC_URL=https://rpc.testnet.chain.robinhood.com
    # The competition runs on this stack for every chain, so the other networks' sites may call it too.
    ROOQ_ALLOWED_ORIGINS_DEFAULT=https://rooq.trade,https://www.rooq.trade,https://elysium.rooq.trade,https://bnb.rooq.trade,https://rooq.space,https://www.rooq.space,https://elysium.rooq.space,https://bnb.rooq.space
    # Perp feeds read the Stock Token reference; crypto feeds were added to price-relay.env by hand.
    ROOQ_CRYPTO_PERPS=0
    # Seconds between routine funding updates per market when nothing trades (each one is a proof on chain).
    ROOQ_RISK_EPOCH_S=1800
    # The $ROOQ token slice of the admin reads Robinhood Chain mainnet. One stack runs it.
    ROOQ_TOKEN_SLICE=1
    # rooq.slice is the cap for everything Rooq runs on the host.
    ROOQ_SLICE_CPU=400%
    ROOQ_SLICE_MEMORY=5G
    ;;
  elysium)
    ROOQ_UNIT=rooq-elysium
    ROOQ_DESCRIPTION="Rooq Elysium testnet private service"
    ROOQ_ENV_ID=elysium-testnet
    ROOQ_CHAIN_ID=99801
    ROOQ_BASE_PORT=8810
    ROOQ_API_HOST=elysium-api.rooq.trade
    ROOQ_RPC_URL=https://testnet-rpc.elysium.kinetiq.xyz
    ROOQ_ALLOWED_ORIGINS_DEFAULT=https://rooq.trade,https://www.rooq.trade,https://elysium.rooq.trade,https://rooq.space,https://www.rooq.space,https://elysium.rooq.space
    # Every perp feed on this deployment is a Coinbase-referenced relay feed, listed in the deployment file.
    ROOQ_CRYPTO_PERPS=1
    # Crypto feeds read Hyperliquid's validator oracle (RELAY_CRYPTO_SOURCE in the price relay).
    ROOQ_CRYPTO_SOURCE=hyperliquid
    # Eleven markets pay for their funding updates in testnet HYPE, so they run as far apart as the one-hour limit allows.
    ROOQ_RISK_EPOCH_S=3000
    ROOQ_TOKEN_SLICE=0
    # rooq-elysium.slice sits inside rooq.slice, so both stacks share the host cap and this one can't take all of it.
    ROOQ_SLICE_CPU=200%
    ROOQ_SLICE_MEMORY=2G
    ;;
  bnb)
    ROOQ_UNIT=rooq-bnb
    ROOQ_DESCRIPTION="Rooq BNB Chain testnet private service"
    ROOQ_ENV_ID=bnb-testnet
    ROOQ_CHAIN_ID=97
    ROOQ_BASE_PORT=8910
    ROOQ_API_HOST=bnb-api.rooq.trade
    ROOQ_RPC_URL=https://bsc-testnet-rpc.publicnode.com
    ROOQ_ALLOWED_ORIGINS_DEFAULT=https://rooq.trade,https://www.rooq.trade,https://bnb.rooq.trade,https://rooq.space,https://www.rooq.space,https://bnb.rooq.space
    ROOQ_CRYPTO_PERPS=1
    ROOQ_CRYPTO_SOURCE=hyperliquid
    # BNB testnet prices the proof verifiers high: at 30 minutes the 11 funding updates cost ~0.27 tBNB a day (measured
    # Dec 3), so they run 50 minutes apart like Elysium's, inside the one-hour limit.
    ROOQ_RISK_EPOCH_S=3000
    ROOQ_TOKEN_SLICE=0
    ROOQ_SLICE_CPU=200%
    ROOQ_SLICE_MEMORY=2G
    ;;
  base)
    ROOQ_UNIT=rooq-base
    ROOQ_DESCRIPTION="Rooq Base Sepolia private service"
    ROOQ_ENV_ID=base-sepolia
    ROOQ_CHAIN_ID=84532
    # 9010 to 9018: clear of the other stacks (8710, 8810, 8910, each plus 0 to 8).
    ROOQ_BASE_PORT=9010
    ROOQ_API_HOST=base-api.rooq.trade
    # Base's own endpoint: public mirrors can accept a send and drop it.
    ROOQ_RPC_URL=https://sepolia.base.org
    ROOQ_ALLOWED_ORIGINS_DEFAULT=https://rooq.trade,https://www.rooq.trade,https://base.rooq.trade,https://rooq.space,https://www.rooq.space,https://base.rooq.space
    ROOQ_CRYPTO_PERPS=1
    # Crypto, stocks, gold, oil and the S&P 500 all read Hyperliquid's validator oracle (main and xyz dexes).
    ROOQ_CRYPTO_SOURCE=hyperliquid
    # Gas on Base Sepolia is about 0.006 gwei, so 12 markets updating every 30 minutes cost about 0.012 ETH a day.
    ROOQ_RISK_EPOCH_S=1800
    # Base makes a block every 2 seconds. Polling faster than that only spends the public endpoint's rate limit.
    ROOQ_POLL_MS=2000
    ROOQ_TOKEN_SLICE=0
    ROOQ_SLICE_CPU=200%
    ROOQ_SLICE_MEMORY=2G
    ;;
  *)
    echo "unknown ROOQ_STACK=$ROOQ_STACK; use elysium, bnb or base, or leave it unset for the Robinhood Chain testnet stack" >&2
    return 1
    ;;
esac
ROOQ_PREFIX=/opt/$ROOQ_UNIT
ROOQ_ETC=/etc/$ROOQ_UNIT
ROOQ_DEPLOYMENT_NAME=privacy-$ROOQ_CHAIN_ID.json

# Prints the systemd template unit for this stack from systemd/rooq@.service.in. The unset stack renders byte for byte the
# unit it has always had; a named stack also pins its name and base port in the unit, where an env file can't drop them.
render_unit() {
  local args=(-e "s|@UNIT@|$ROOQ_UNIT|g" -e "s|@DESCRIPTION@|$ROOQ_DESCRIPTION|g" -e "s|@PREFIX@|$ROOQ_PREFIX|g" -e "s|@ETC@|$ROOQ_ETC|g" -e "s|@ROOQ_ENV@|$ROOQ_ENV_ID|g")
  if [ -z "$ROOQ_STACK" ]; then
    args+=(-e '/^@STACK_ENVIRONMENT@$/d')
  else
    args+=(-e "s|^@STACK_ENVIRONMENT@\$|Environment=ROOQ_STACK=$ROOQ_STACK PRIVATE_BASE_PORT=$ROOQ_BASE_PORT|")
  fi
  sed "${args[@]}" "$1"
}
