# Terra v0.3.1 Test and Performance Report

## Validation environment and commands

- CPython 3.12.3, Linux 6.12.120, x86_64, glibc 2.39.
- `terra/.venv` with the repository's declared requirements; no dependencies were added.
- No live GitHub, model, Discord, Windows or NAS service was used.

Commands run from the repository root:

```sh
cd terra
.venv/bin/python -m compileall -q app.py bot.py devices.py agent.py repositories.py tests
.venv/bin/python -m unittest discover -s tests -v
.venv/bin/python -m pip check
cd ..
git diff --check
```

Result: **33 tests passed, 0 failed**; compilation passed; `pip check` reported no broken requirements; `git diff --check` passed. The test run emits a third-party Starlette `TestClient` deprecation warning about `httpx`; it does not fail tests. Automated lint, CodeQL, dependency vulnerability audit, and dedicated secret-scanning tools were not available in the local environment. The manifest has no dependency changes in this task.

The unrelated Cyferion chat-server regression suite was attempted with `terra/.venv/bin/python -m unittest discover -s Cyferion.tech/Python-servers/chat-room-py/tests -v` but could not import `jwt` (`ModuleNotFoundError`). No packages were installed.

## Requirements-to-tests matrix

| Requirement | Verification |
|---|---|
| Owner authentication, repository capabilities, unauthorized access, duplicate registration, invalid IDs and traversal | `test_authentication`, `test_authorization_and_path_traversal`, `test_register_list_analysis_and_report`, `test_analysis_cancel_and_capability` |
| Approved-root validation, symlinks, untrusted local Git metadata | `test_repository_configuration_rejects_relative_and_root_paths`, `test_symlink_source_is_not_read`, `test_local_git_provider_does_not_read_repository_metadata` |
| Malformed source and malformed GitHub metadata responses | `test_malformed_python_source_is_reported_without_aborting`, `test_provider_rejects_malformed_repository_metadata` |
| File, directory, byte, binary and oversized-file bounds | `test_file_directory_and_byte_limits_are_reported`, `test_oversized_and_binary_files_are_bounded` |
| Filesystem mutation and cache invalidation, including added files and in-place edits during digest | `test_filesystem_change_during_analysis_disables_cache`, `test_new_file_during_cache_digest_prevents_cached_report`, `test_in_place_file_change_during_cache_digest_prevents_cached_report` |
| Secret redaction and prompt-injection-as-untrusted-content | `test_register_list_analysis_and_report` |
| GitHub response shape, pagination host validation, rate limiting, timeouts, metadata and CI failure summaries | `test_provider_invalid_json_rate_limit_and_pagination_host`, `test_provider_timeout_retries_are_bounded`, `test_provider_github_metadata_and_failure_summaries` |
| Durable queueing, atomic claims, leases, interrupted-job recovery, cancellation and ownership races | `test_analysis_is_queued_then_persisted`, `test_worker_claim_is_atomic_and_expired_lease_is_requeued`, `test_analysis_cancel_and_capability`, `test_analysis_cancellation_wins_completion_race` |
| Idempotency, concurrent duplicate task creation, task transitions and task-event history | `test_idempotent_task_creation`, `test_concurrent_idempotent_task_creation`, `test_task_lifecycle` |
| Legacy migration, rollback on failure and database consistency | `test_migration_preserves_legacy_tasks`, `test_failed_migration_rolls_back_without_dropping_legacy_table`, `test_analysis_is_queued_then_persisted` |
| Device isolation, telemetry validation, signature contract and revocation | `test_device_auth_and_isolation`, `test_stale_bad_and_invalid_samples`, `test_signature_contract`, `test_offline_recovery_and_revocation` |

Windows junction/reparse behavior was not executable on this Linux host. The scanner rejects detected reparse points, but the Windows open-time race remains best-effort. No external GitHub calls were made; provider behavior was mocked.

## Synthetic filesystem measurements

The scanner (`inspect_files`) and analyzer (`analyze_repository`) were called directly on flat temporary repositories of 30-byte Python files. Times are single-run wall-clock seconds; memory is peak Python allocation via `tracemalloc`. No analysis cache hit occurred.

| Files | Scanner seconds | Scanner peak bytes | Analyzer seconds | Analyzer peak bytes | Inspected / skipped | Findings |
|---:|---:|---:|---:|---:|---:|---|
| 100 | 0.024923 | 11,040 | 0.056144 | 1,096,748 | 100 / 0 | 2 |
| 500 | 0.124431 | 11,920 | 0.287698 | 1,102,992 | 500 / 0 | 2 |
| 1,000 | 0.254841 | 23,528 | 0.662176 | 1,121,435 | 1,000 / 0 | 2 |
| 5,000 | 1.444384 | 104,464 | 3.021188 | 1,258,187 | 5,000 / 0 | 2 |

Each fixture produced one configuration and one testing heuristic finding. These tiny, uniform files are not representative workload data; `tracemalloc` excludes native allocations and process RSS. Git metadata was stubbed and database operations were in-memory. CPU use, SQLite growth, concurrent API responsiveness and cancellation latency were not measured. On an 8 GB NAS, retain the default single worker until measurements on representative repositories justify increasing concurrency.

## Known validation gaps

- No Windows junction/reparse-point run, live NAS test, or real GitHub API integration test.
- Performance results are single-run measurements, not statistically sampled benchmarks.
- No automated lint, CodeQL, dependency audit, or secret-scanning executable was available.
- The test suite validates cooperative cancellation between operations; one in-flight GitHub HTTP call can last up to its configured 10-second timeout.

# Unified integration validation (v0.3.3-rc.1, branch `terra/unified-integration`)

The sections above describe the v0.3.1 baseline and are kept for history. Their "Windows not executable" and "no scanner available" gaps are superseded by the table below. The 33-test backend suite was expanded, not replaced.

| Environment | Command | Result |
|---|---|---|
| Windows 11, CPython 3.13.17 (venv) | `python -W error::ResourceWarning -m unittest discover -s tests` in `terra/` | 51 tests, 0 failures, 1 skipped (file symlink privilege, WinError 1314) |
| Linux (Docker `python:3.12-slim`, Python 3.12.16, matches CI/Dockerfile) | same, plus `compileall` and `pip check` | 51 tests, 0 failures, 0 skipped; compile OK; no broken requirements |
| Windows, Node 22 | `node --test tests/*.test.mjs` | 6/6 (baseline `origin/main`: 2/6) |
| Linux (WSL Ubuntu), Node 22.15 | same | 6/6 |
| Browser (integrated Chromium, loopback server, throwaway data) | scripted dashboard session | Login, registration, analysis, report, findings, nonadjacent compare (resolved finding shown), cancel/task controls, no console errors; no horizontal overflow at 1280/768/390 px in all 8 workspaces; injected `<img onerror>`/`<script>` task title rendered as inert text |
| ESLint | `npm run lint` | exit 0 |
| gitleaks 8.30.0 | `git` (all history and `a093fc6..HEAD`) and `dir terra` with `--redact` | no leaks |
| `scripts/check-secrets.py` | `--tracked` and `--range a093fc6..HEAD` | pass |
| pip-audit | all four `terra/requirements*.txt` | no known vulnerabilities |
| npm audit | repository root | 0 vulnerabilities |
| Docker | `docker build terra`, import `app` in the image | builds; reports `0.3.3-rc.1` |

## Defect reproduction (baseline `a093fc6` on Windows: 33 tests, 3 failures, 5 errors — matches the audit)

| Defect | Reproduction | Regression test |
|---|---|---|
| File snapshot identity mismatch disabled caching on Windows | `DirEntry.stat()` returned `st_dev=0, st_ino=0` vs real `Path.stat()` values; 3 cache tests failed | `test_file_signatures_match_later_path_stat` (fails on old code) plus the three existing cache tests |
| Nonadjacent comparison omitted resolved findings | compare used the newer report's adjacent lifecycle | `test_nonadjacent_comparison_reports_resolved_findings` (fails on old code); also verified live through the dashboard |
| SQLite cleanup `PermissionError` on Windows | tests used `with sqlite3.connect()` which does not close | tests use `contextlib.closing`; suite runs with `-W error::ResourceWarning` |
| Windows symlink tests errored (WinError 1314) | no privilege | junction fallback for directories; documented skip for the file symlink |
| Root secret-check tests (4 failed on Windows) | newline filename, `sh`, `git add` of ignored path | `repair/audit-test-portability` cherry-picked |
| Revoked GitHub approval still analyzable; analysis status/report/compare ignored capabilities | code review of `a093fc6` | `test_revoked_github_approval_blocks_analysis`, `test_report_endpoints_enforce_repository_capabilities` (both fail on old code) |

## Not executed / unavailable

- `docker compose` (plugin absent), CodeQL, a live Discord bot, live GitHub, Ollama, a NAS, and a Windows reparse-point race against an untrusted writer.
- Performance figures above this section were measured on the baseline and were not re-measured.
- The v0.3.2 backend-hardening tests (its reported 38) could not be run: that workspace is not available.
