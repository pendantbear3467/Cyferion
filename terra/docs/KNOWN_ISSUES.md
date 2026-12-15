# Terra Known Issues

- Local analysis reads the current working tree, not a detached checkout of the configured branch. It intentionally does not read local Git metadata or launch Git commands; reports identify inspected content by digest, so local commit history is unavailable. Uncommitted changes are included.
- GitHub CI/PR data is read-only metadata and summaries. Workflow logs, complete PR patch bodies, build execution and failure reproduction are intentionally excluded.
- The GitHub API integration is bounded and may return rate-limit/provider errors. It requires the repository allowlist; private repository metadata additionally requires an operator-provided read-only token.
- Deterministic rules are heuristics. “Resolved” means a prior deterministic rule did not match when the same file was fully re-read; it is not a human code-review verdict.
- Filesystem traversal is race-resistant on POSIX through descriptor-relative opens. On Windows, reparse-point checks are best effort; do not use an approved root writable by untrusted local users.
- Analysis cancellation is cooperative and checked during directory/file processing; a single in-flight GitHub HTTP call can take up to 10 seconds.
- SQLite is suitable for the current single NAS service; multi-host distributed scheduling is deferred.
- Existing task migration preserves legacy `pending`, `in_progress`, and `done` states for compatibility.
