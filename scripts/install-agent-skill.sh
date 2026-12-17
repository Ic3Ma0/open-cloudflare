#!/bin/sh
# Install the open-cloudflare CLI shim and agent skill symlinks (idempotent).
# Usage: sh scripts/install-agent-skill.sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
SKILL="$ROOT/skills/open-cloudflare"
BIN_DIR="${HOME}/.local/bin"
mkdir -p "$BIN_DIR"
ln -sfn "$ROOT/bin/open-cloudflare" "$BIN_DIR/open-cloudflare"
for d in "$HOME/.agents/skills" "$HOME/.claude/skills" "$HOME/.codex/skills"; do
  mkdir -p "$d"
  ln -sfn "$SKILL" "$d/open-cloudflare"
done
printf 'CLI:    %s/open-cloudflare -> %s/bin/open-cloudflare\n' "$BIN_DIR" "$ROOT"
printf 'Skill:  %s/.agents/skills/open-cloudflare\n' "$HOME"
printf '        (also %s/.claude/skills and %s/.codex/skills)\n' "$HOME" "$HOME"
printf 'Next:   open-cloudflare --check && open-cloudflare --help | tail -1\n'
