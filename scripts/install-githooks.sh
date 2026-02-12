#!/usr/bin/env bash
set -euo pipefail

echo "Configuring git hooksPath -> .githooks"
git config core.hooksPath .githooks

echo "Done. Current setting: $(git config --get core.hooksPath)"
