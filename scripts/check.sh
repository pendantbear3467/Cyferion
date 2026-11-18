#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

npm run lint
npm test
npm --prefix Cyferion.tech/services/BACKEND-JS test
npm --prefix Cyferion.tech/services/frontend-react run lint
npm --prefix Cyferion.tech/services/frontend-react test
npm --prefix Cyferion.tech/services/frontend-react run build
python3 -m unittest discover -s Cyferion.tech/Python-servers/chat-room-py/tests -v
python3 -m compileall -q Cyferion.tech/Python-servers scripts/check-secrets.py
python3 scripts/check-secrets.py --tracked
sh -n .githooks/pre-commit .githooks/pre-push
bash -n scripts/install-githooks.sh scripts/check.sh scripts/run-gitleaks.sh
