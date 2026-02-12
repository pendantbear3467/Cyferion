# Git hooks (env/secret protection)

This repo includes hooks that block commits/pushes when `.env`/secrets-like files are staged.

## Enable

Run one of:

- PowerShell: `./scripts/install-githooks.ps1`
- Bash: `./scripts/install-githooks.sh`

Or manually:

```bash
git config core.hooksPath .githooks
```

## Bypass (not recommended)

- Commit bypass for a single command: `ALLOW_ENV_COMMIT=1 git commit ...`
- `git commit --no-verify` and `git push --no-verify` bypass hooks, so CI still matters.
