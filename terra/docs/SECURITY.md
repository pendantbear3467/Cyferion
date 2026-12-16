# Terra Security

- The owner bearer token must be at least 32 ASCII characters. Device keys are distinct and telemetry-only.
- Repository registration requires configured approved local roots or explicit GitHub allowlisting; repository capabilities are checked per operation.
- Local paths are resolved and revalidated at analysis time. On POSIX, file reads are descriptor-relative and use `O_NOFOLLOW`; Windows fallback rejects symlinks/reparse points before opening. Directory traversal and source sizes are bounded.
- Local Git metadata is not read and no Git subprocess is launched: repository-controlled `.git`, `commondir`, alternates and config files can redirect reads outside the approved source tree. Local analysis uses the bounded source-content digest as its revision identity. GitHub API calls remain read-only, allowlisted and bounded.
- GitHub uses fixed HTTPS `api.github.com` URLs, a read-only token from server environment, no redirects or environment proxy, capped pagination/responses, timeouts and bounded retries. Secrets are not logged. Commit/PR/job labels are treated as untrusted and redacted before persistence.
- Cancellation and completion use SQLite transactions and worker ownership checks; active jobs carry leases/heartbeats, and expired leases are retried only within the configured attempt budget.
- Repository content is untrusted. Prompt-injection findings are informational and do not affect authorization. No content is sent to the model or executed.
- SQLite migration of the task table is transactional and preserves legacy task IDs and states.
- No remote command execution, autonomous authority change, PR mutation, merge, or deployment is implemented.
- Every operator route requires the bearer token (a route-enumeration test enforces this); only device heartbeats use per-device HMAC signatures. Analysis status, analysis report and comparison endpoints enforce the same repository capabilities as the other repository endpoints, and `compare` is scoped to the repository in the URL.
- Approval is re-checked when an analysis runs: local paths must still resolve beneath an approved root and GitHub repositories must still be on `TERRA_GITHUB_REPOSITORIES`, so removing an approval stops queued and retried analyses.
- The dashboard builds all DOM with text nodes (no HTML string APIs; a test forbids them), keeps the token in memory only, loads no external resources and exposes no Git branch/remote/checkout operations. Its inline script still depends on the CSP `script-src 'unsafe-inline'`; moving it to a same-origin file would allow a stricter CSP.
- The Discord bot accepts commands only from the configured owner in direct messages and resolves repository identifiers against the API before use; identifiers never reach a URL unvalidated.
