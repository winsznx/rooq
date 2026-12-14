#!/usr/bin/env bash
# Moves every Rooq stack from one host to another, run from an operator machine with SSH to both (aliases below).
# Order matters: the old host stops first, so one set of keys never sends transactions from two hosts, then the final
# state is copied, then the new host starts and Caddy takes the API hostnames. Run it right after the DNS A records for
# api, bnb-api and elysium-api point at the new host. Rollback: ROLLBACK=1 starts the old host again and stops the new one.
#
#   OLD=kordaen NEW=rooq-vps infra/vps/cutover-to-new-host.sh
#   ROLLBACK=1 OLD=kordaen NEW=rooq-vps infra/vps/cutover-to-new-host.sh
set -euo pipefail
OLD="${OLD:?ssh alias of the host Rooq runs on now}"
NEW="${NEW:?ssh alias of the host Rooq moves to}"
STACKS="rooq rooq-bnb rooq-elysium"
SERVICES="read-api relayer queue coordinator risk-a risk-b maker price-relay analytics"
units() { for s in $STACKS; do for v in $SERVICES; do printf '%s@%s ' "$s" "$v"; done; done; }
UNITS="$(units)"

if [ -n "${ROLLBACK:-}" ]; then
  ssh "$NEW" "systemctl stop $UNITS; systemctl disable $UNITS >/dev/null 2>&1 || true"
  ssh "$OLD" "sudo systemctl enable $UNITS >/dev/null 2>&1; sudo systemctl start $UNITS"
  echo "rolled back: services run on $OLD again; point DNS back at it"
  exit 0
fi

echo "== stopping every Rooq service on $OLD"
ssh "$OLD" "sudo systemctl stop $UNITS; sudo systemctl disable $UNITS >/dev/null 2>&1 || true; systemctl list-units 'rooq*@*' --state=running --no-legend | wc -l"

echo "== copying final service state"
ssh "$NEW" "systemctl stop 'rooq*@*' 2>/dev/null || true"
ssh "$OLD" "cd /var && sudo tar -czf - \$(for s in $STACKS; do sudo test -d lib/private/\$s && echo lib/private/\$s; echo cache/private/\$s; done)" |
  ssh "$NEW" "set -e; install -d -m 700 /var/lib/private /var/cache/private; for s in $STACKS; do rm -rf /var/lib/private/\$s /var/cache/private/\$s; done; tar -C /var -xzf -"

echo "== starting every Rooq service on $NEW"
ssh "$NEW" "systemctl daemon-reload; systemctl enable $UNITS >/dev/null 2>&1; systemctl start $UNITS; sleep 20; systemctl list-units 'rooq*@*' --no-legend --plain | awk '{print \$4}' | sort | uniq -c"

echo "== Caddy takes the API hostnames on $NEW"
ssh "$NEW" "install -m 644 /etc/caddy/Caddyfile.rooq /etc/caddy/Caddyfile && systemctl reload caddy && systemctl is-active caddy"

echo "== local health on $NEW"
ssh "$NEW" 'for p in 8710 8910 8810; do printf "%s " $p; curl -s -m 10 127.0.0.1:$p/v1/sync | head -c 110; echo; done'
echo "done. Check https://api.rooq.trade/v1/sync, bnb-api and elysium-api once DNS has moved."
