#!/usr/bin/env bash
set -euo pipefail

echo "Configuring git hooksPath -> .githooks"
cd "$(git rev-parse --show-toplevel)"
chmod +x .githooks/pre-commit .githooks/pre-push
git config core.hooksPath .githooks

echo "Done. Current setting: $(git config --get core.hooksPath)"
