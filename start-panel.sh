#!/usr/bin/env bash
# Runs the panel in this terminal. It guides you through setting up SixM and runs the server. Ctrl+C stops both.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")" || exit 1
command -v node > /dev/null || { echo "Install Node.js 22.13 or newer first: https://nodejs.org/" >&2; exit 1; }
export NODE_NO_WARNINGS=1 VICEWARDEN_RESTARTS=1
PID=
trap 'kill -TERM "$PID" 2> /dev/null' TERM HUP
trap : INT # Ctrl+C reaches the panel too, which then stops by itself
while :; do
    node server.js <&0 & PID=$!
    while :; do
        wait "$PID"; CODE=$?
        kill -0 "$PID" 2> /dev/null || break
    done
    # The panel ends with 75 after an update, to be started again.
    [ "$CODE" = 75 ] || exit "$CODE"
done
