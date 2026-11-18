# Local credential checks

Run `bash scripts/install-githooks.sh` (Unix) or
`./scripts/install-githooks.ps1` (PowerShell) to opt in. Python 3 is required.
Hooks are tracked as executable; the Unix installer also repairs permissions.

The pre-commit hook checks staged blobs. The pre-push hook checks each commit
being introduced, including credentials subsequently deleted in the same push.
Neither prints matched credential values. Deleting refs is allowed.

Environment files, including `.env.example`, remain prohibited by repository
policy. Document variable names and placeholders in Markdown instead.

The local filename/high-signal checks are deliberately limited. CI also runs
Gitleaks; Git hooks can be bypassed with `--no-verify`, so they are not a security
boundary. Enable required CI checks in GitHub separately; repository settings
are not changed by these scripts.
