#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export HOME="${HOME:-/root}"
git add data/status.json
if git diff --cached --quiet; then
  echo "status.json unchanged"
  exit 0
fi
git commit -m "chore: publish server status.json [skip ci]"
if ! git pull --rebase origin main; then
  git checkout --theirs -- data/status.json
  git add data/status.json
  GIT_EDITOR=true git rebase --continue
fi
git push origin HEAD:main
