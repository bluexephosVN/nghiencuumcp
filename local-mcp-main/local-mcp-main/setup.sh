#!/usr/bin/env bash
# One-command setup for macOS, Linux and WSL.
#   ./setup.sh            interactive
#   ./setup.sh --yes      accept all defaults
#   ./setup.sh --no-start configure only
# Ensures Node.js >= 20.12 is available (installs it without admin rights via nvm,
# or via Homebrew on macOS), then runs the interactive wizard in scripts/setup.mjs.
set -eo pipefail   # no -u: nvm.sh is not nounset-safe

cd "$(dirname "$0")"
NVM_VERSION="v0.40.3"
MIN_MAJOR=20
MIN_MINOR=12

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
ok()   { printf '  \033[32m✔\033[0m %s\n' "$*"; }
die()  { printf '  \033[31m✘\033[0m %s\n' "$*" >&2; exit 1; }

case "$(uname -s)" in
  Darwin) OS=macos ;;
  Linux)  if grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; then OS=wsl; else OS=linux; fi ;;
  MINGW*|MSYS*|CYGWIN*) die "On Windows run setup.cmd (or setup.ps1) from PowerShell / Command Prompt instead." ;;
  *) die "Unsupported OS: $(uname -s)" ;;
esac
bold "local-mcp-server bootstrap ($OS)"

node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local v major minor
  v="$(node -p 'process.versions.node' 2>/dev/null)" || return 1
  major="${v%%.*}"; minor="${v#*.}"; minor="${minor%%.*}"
  [ "$major" -gt "$MIN_MAJOR" ] || { [ "$major" -eq "$MIN_MAJOR" ] && [ "$minor" -ge "$MIN_MINOR" ]; }
}

load_nvm() {
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
}

ask_yes() {
  # $1 = question; default yes. Non-interactive (no TTY) => yes.
  [ -t 0 ] || return 0
  local a; read -r -p "  $1 [Y/n] " a || true
  [[ -z "$a" || "$a" =~ ^[Yy] ]]
}

install_node_nvm() {
  command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 \
    || die "Need curl or wget to install Node.js. Install one (e.g. 'sudo apt install curl') and re-run."
  if ! load_nvm || ! command -v nvm >/dev/null 2>&1; then
    echo "  Installing nvm $NVM_VERSION into ~/.nvm (no admin rights needed)..."
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh" | bash
    else
      wget -qO- "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh" | bash
    fi
    load_nvm || die "nvm installed but could not be loaded. Open a new terminal and re-run ./setup.sh"
  fi
  nvm install --lts
  nvm alias default 'lts/*' >/dev/null
  nvm use --lts >/dev/null
}

load_nvm || true
if node_ok; then
  ok "Node.js $(node -v) found"
else
  if command -v node >/dev/null 2>&1; then
    warn "Node.js $(node -v) is too old (need >= $MIN_MAJOR.$MIN_MINOR)."
  else
    warn "Node.js is not installed."
  fi
  if [ "$OS" = macos ] && command -v brew >/dev/null 2>&1; then
    ask_yes "Install Node.js LTS with Homebrew (brew install node)?" || die "Install Node.js >= $MIN_MAJOR.$MIN_MINOR from https://nodejs.org then re-run ./setup.sh"
    brew install node
  else
    ask_yes "Install Node.js LTS with nvm into your home folder (no sudo)?" \
      || die "Install Node.js >= $MIN_MAJOR.$MIN_MINOR (https://nodejs.org or your package manager) then re-run ./setup.sh"
    install_node_nvm
  fi
  hash -r
  node_ok || die "Node.js install did not succeed. Install Node.js >= $MIN_MAJOR.$MIN_MINOR manually from https://nodejs.org and re-run."
  ok "Node.js $(node -v) installed"
  [ "$OS" = macos ] || warn "Open a new terminal afterwards (or run: source ~/.nvm/nvm.sh) so 'node' and 'npm' are on your PATH."
fi

command -v npm >/dev/null 2>&1 || die "npm not found next to node. Reinstall Node.js from https://nodejs.org"

exec node scripts/setup.mjs "$@"
