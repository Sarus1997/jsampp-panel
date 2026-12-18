#!/usr/bin/env sh
# Double-click / run: starts JSAMPP Panel (first run installs the components automatically).
cd "$(dirname "$0")" || exit 1
if [ ! -x node_modules/.bin/electron ]; then
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "Node.js is required for the first run: https://nodejs.org (install the LTS version, then run this again)."
    printf "Press Enter to close..."; read _; exit 1
  fi
  echo "First run: installing components (needs internet, a few minutes)..."
  npm install --no-audit --no-fund || { echo "Install failed."; printf "Press Enter to close..."; read _; exit 1; }
fi
exec node_modules/.bin/electron .
