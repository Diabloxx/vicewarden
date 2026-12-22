#!/usr/bin/env bash
# Runs the panel in this terminal. It guides you through setting up SixM and runs the server. Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
command -v node > /dev/null || { echo "Install Node.js 22.13 or newer first: https://nodejs.org/" >&2; exit 1; }
NODE_NO_WARNINGS=1 exec node server.js
