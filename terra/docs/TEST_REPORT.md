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
