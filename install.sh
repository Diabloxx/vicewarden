#!/usr/bin/env bash
# Installs or updates the panel as a Linux service, for a SixM server that runs as a service too.
#
#   sudo ./install.sh [--name "Unscripted RP"] [--bind <address>] [--port 40150]
#   sudo ./install.sh --install-sixm [--description TEXT] [--max-players N] [--game-port N] [--public-address HOST]
#       also installs SixM first, with SixM's own installer, when it is not on this machine
#   sudo ./install.sh --update                  only replaces the panel; the update button uses this
#   sudo ./install.sh --uninstall [--purge]     --purge also deletes panel accounts, history and its log
#
# The first run turns on SixM's management API on 127.0.0.1, which needs one restart of the game server.
set -euo pipefail
APP=/opt/vicewarden STATE=/var/lib/vicewarden DATA=/srv/sixm/sixm-data
UNIT=/etc/systemd/system/vicewarden.service UPDATER=/etc/systemd/system/vicewarden-update.service SIXM_UPDATER=/etc/systemd/system/vicewarden-sixm-update.service RULES=/etc/polkit-1/rules.d/50-vicewarden.rules
NAME="" BIND="" PORT="" UPDATE=0 UNINSTALL=0 PURGE=0 SIXM=0 SIXM_ARGS=()
die() { echo "error: $*" >&2; exit 1; }
while [ $# -gt 0 ]; do
    case $1 in
        --name) NAME=${2:?}; shift 2 ;;
        --bind) BIND=${2:?}; shift 2 ;;
        --port) PORT=${2:?}; shift 2 ;;
        --install-sixm) SIXM=1; shift ;;
        --description|--max-players|--public-address) SIXM_ARGS+=("$1" "${2:?}"); shift 2 ;;
        --game-port) SIXM_ARGS+=(--port "${2:?}"); shift 2 ;;
        --update) UPDATE=1; shift ;;
        --uninstall) UNINSTALL=1; shift ;;
        --purge) PURGE=1; shift ;;
        *) die "unknown option $1" ;;
    esac
done
[ "$(id -u)" = 0 ] || die "run it with sudo: sudo ./install.sh"

if [ "$UNINSTALL" = 1 ]; then
    systemctl disable --quiet --now vicewarden 2>/dev/null || true
    rm -f "$UNIT" "$UPDATER" "$SIXM_UPDATER" "$RULES"
    rm -rf "$APP"
    systemctl daemon-reload
    [ "$PURGE" = 0 ] || rm -rf "$STATE"
    echo "Removed the panel. The game server keeps running. Its management API stays on, on 127.0.0.1 only;"
    echo "to turn it off, set enabled = false under [management_api] in $DATA/server.toml."
    exit 0
fi

# Keep the address of an earlier install unless told otherwise.
old() { sed -n "s/^Environment=.*$1=\([^ ]*\).*/\1/p" "$UNIT" 2>/dev/null || true; }
BIND=${BIND:-$(old PANEL_BIND)}; BIND=${BIND:-private}
PORT=${PORT:-$(old PANEL_PORT)}; PORT=${PORT:-40150}
[[ $BIND = private || $BIND =~ ^[0-9a-fA-F.:]+$ ]] || die "--bind must be an IP address, or private"
[[ $PORT =~ ^[0-9]+$ ]] && [ "$PORT" -ge 1024 ] && [ "$PORT" -le 65535 ] || die "--port must be 1024 to 65535"
NODE=$(PATH=/usr/local/bin:/usr/bin:/bin command -v node) || die "Node.js 22.13 or newer is needed in /usr/bin or /usr/local/bin"
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' || die "Node.js 22.13 or newer is needed (this is $("$NODE" -v))"
if ! systemctl is-active --quiet vicewarden && ss -Hltn "sport = :$PORT" | grep -q .; then die "port $PORT is in use. Choose another with --port"; fi
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
if [ ! -f "$DATA/server.toml" ] || [ ! -f /etc/systemd/system/sixm.service ]; then
    if [ "$SIXM" = 0 ]; then
        [ -t 0 ] || die "SixM is not installed as a service here. Add --install-sixm to install it too"
        read -r -p "SixM is not installed as a service here. Install it now with SixM's own installer? [Y/n] " ANSWER
        [[ ! $ANSWER =~ ^[Nn] ]] || die "the panel needs a SixM server"
    fi
    SCRIPT=$(mktemp)
    trap 'rm -f "$SCRIPT"' EXIT
    curl -fsSL --proto '=https' https://downloads.sixm.win/server/install.sh -o "$SCRIPT" || die "SixM's installer could not be downloaded"
    bash "$SCRIPT" --name "${NAME:-Unscripted RP}" ${SIXM_ARGS[@]+"${SIXM_ARGS[@]}"}
    [ -f "$DATA/server.toml" ] || die "SixM was not installed"
elif [ ${#SIXM_ARGS[@]} -gt 0 ]; then
    echo "SixM is already installed: its description, slots, port and address stay as they are."
fi

[ "$UPDATE" = 0 ] || [ -f "$UNIT" ] || die "the panel is not installed yet. Run it without --update"

# The version that works now comes back if the new one does not start.
KEEP=$(mktemp -d)
trap 'rm -rf "$KEEP" ${SCRIPT:+"$SCRIPT"}' EXIT
if [ -f "$UNIT" ] && systemctl is-active --quiet vicewarden; then
    cp -a "$APP" "$KEEP/app"
    for f in "$UNIT" "$UPDATER" "$SIXM_UPDATER" "$RULES"; do [ ! -f "$f" ] || cp -a "$f" "$KEEP/"; done
fi

echo "Copying the panel to $APP"
rm -rf "$APP.new"
install -d -m 755 "$APP.new"
cp -r "$SRC"/{server.js,package.json,lib,public} "$APP.new/"
chown -R root:root "$APP.new"
chmod -R u=rwX,go=rX "$APP.new"
rm -rf "$APP"
mv "$APP.new" "$APP"
install -d -o sixm -g sixm -m 700 "$STATE"
# Accounts made while trying the panel from this folder move along.
if [ ! -f "$STATE/users.json" ] && [ -f "$SRC/data/panel/users.json" ] && [ ! -L "$SRC/data/panel/users.json" ]; then
    install -o sixm -g sixm -m 600 "$SRC/data/panel/users.json" "$STATE/users.json"
    echo "Kept the panel accounts from $SRC/data"
fi

if [ "$UPDATE" = 0 ]; then
# The first install names the server; later runs only when asked, so a name set in the panel stays.
[ -n "$NAME" ] || [ -f "$STATE/api.key" ] || NAME="Unscripted RP"

as_sixm() { (cd / && runuser -u sixm -- "$@"); }
CHANGED=$(as_sixm env PANEL_MODE=systemd "$NODE" "$APP/lib/connect.js" "$NAME")
api_up() {
    local key port
    key=$(cat "$STATE/api.key")
    port=$(awk '/^\[/{s=$0} s=="[management_api]" && /^port/{print $3}' "$DATA/server.toml")
    for _ in $(seq 1 120); do
        # The key goes in on standard input, not on the command line other users can read.
        printf 'header = "Authorization: Bearer %s"\n' "$key" | curl -fsS -m 3 -K - "http://127.0.0.1:$port/api/v1/status" > /dev/null 2>&1 && return 0
        sleep 0.5
    done
    return 1
}
if [ "$CHANGED" = changed ] && systemctl is-active --quiet sixm; then
    echo "Restarting the SixM server to turn on its management API"
    systemctl restart sixm
    if ! api_up; then
        echo "The server did not come up with the new settings. Putting the old ones back." >&2
        install -o sixm -g sixm -m 600 "$STATE/server.toml.before-panel" "$DATA/server.toml"
        systemctl restart sixm
        die "nothing changed on the game server. See: sudo sixm logs"
    fi
fi
fi

install -d -m 750 /etc/polkit-1/rules.d
[ -z "$(getent group polkitd)" ] || chgrp polkitd /etc/polkit-1/rules.d
install -m 644 "$SRC/deploy/50-vicewarden.rules" "$RULES"
sed -e "s|@BIND@|$BIND|; s|@PORT@|$PORT|; s|@NODE@|$NODE|" "$SRC/deploy/vicewarden.service.in" > "$UNIT"
sed -e "s|@NODE@|$NODE|" "$SRC/deploy/vicewarden-update.service.in" > "$UPDATER"
install -m 644 "$SRC/deploy/vicewarden-sixm-update.service.in" "$SIXM_UPDATER"
systemctl daemon-reload
systemctl enable --quiet vicewarden
systemctl restart vicewarden
[[ $BIND == *:* ]] && HOST="[$BIND]" || HOST=$BIND
case $BIND in private|0.0.0.0|::) LOCAL=127.0.0.1 ;; *) LOCAL=$HOST ;; esac
panel_up() {
    for _ in $(seq 1 40); do
        # It has to stay up, not just answer once.
        if curl -fsS -m 2 "http://$LOCAL:$PORT/api/me" > /dev/null 2>&1; then sleep 1; systemctl is-active --quiet vicewarden && return 0; fi
        sleep 0.5
    done
    return 1
}
if ! panel_up; then
    journalctl -u vicewarden -n 20 --no-pager -o cat >&2
    [ -d "$KEEP/app" ] || die "the panel did not start"
    rm -rf "$APP"
    cp -a "$KEEP/app" "$APP"
    rm -f "$UPDATER" "$SIXM_UPDATER"
    for f in "$UNIT" "$UPDATER" "$SIXM_UPDATER" "$RULES"; do [ ! -f "$KEEP/${f##*/}" ] || cp -a "$KEEP/${f##*/}" "$f"; done
    systemctl daemon-reload
    systemctl restart vicewarden
    panel_up || die "the new version did not start, and neither did the old one. See: journalctl -u vicewarden"
    die "the new version did not start, so the old one is back"
fi
[ "$UPDATE" = 0 ] || { echo "The panel is updated"; exit 0; }

echo
echo "The panel is running. Open it at:"
"$NODE" -e 'import(process.argv[1]).then((m) => m.addresses(process.argv[2], process.argv[3]).forEach((a) => console.log(`  ${a}`)))' "$APP/lib/network.js" "$BIND" "$PORT"
[ ! -f "$STATE/setup-pin" ] || echo "Setup PIN for the first sign-in: $(cat "$STATE/setup-pin")"
if [ "$BIND" != 127.0.0.1 ] && command -v ufw > /dev/null && ufw status 2>/dev/null | grep -q '^Status: active'; then
    echo "The ufw firewall is on. If another device cannot open the panel, allow your local network:"
    NETS=$(ip -o -4 route show proto kernel scope link 2>/dev/null | awk '$3 !~ /^(docker|br-|veth|virbr|tailscale|tun|wg)/ && $1 ~ /\// && !seen[$1]++ {print $1}') || true
    for net in ${NETS:-192.168.0.0/16}; do echo "  sudo ufw allow from $net to any port $PORT proto tcp"; done
fi
