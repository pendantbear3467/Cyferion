#!/usr/bin/env python3
"""Check Git blobs without printing credentials or changing the index.

This limited filename/high-signal check complements Gitleaks in CI.
"""

import argparse
import fnmatch
import pathlib
import re
import subprocess
import sys


def git(*args):
    return subprocess.check_output(["git", *args])


def forbidden_path(path):
    parts = pathlib.PurePosixPath(path.lower()).parts
    name = parts[-1]
    patterns = (
        ".env", ".env.*", "*.env", "*.env.*", ".envrc", ".envrc.*",
        ".npmrc", ".pypirc", ".netrc", "*.pem", "*.key", "*.p12",
        "*.pfx", "*.jks", "*.keystore", "*.tfstate", "*.tfstate.*",
        "id_rsa*", "id_dsa*", "id_ecdsa*", "id_ed25519*",
        "*serviceaccount*.json", "*service-account*.json", "*adminsdk*.json",
        "compose.override.yml", "compose.override.yaml",
        "docker-compose.override.yml", "docker-compose.override.yaml",
    )
    sensitive_dirs = {".ssh", ".aws", ".azure", ".gcp", ".direnv", "secret", "secrets"}
    return any(fnmatch.fnmatchcase(name, pattern) for pattern in patterns) or bool(
        sensitive_dirs.intersection(parts[:-1])
    )


SECRET_PATTERNS = (
    re.compile(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(rb"\bghp_[A-Za-z0-9]{20,}\b"),
    re.compile(rb"\bgithub_pat_[A-Za-z0-9_]{20,}\b"),
    re.compile(rb"\bxox[baprs]-[A-Za-z0-9-]{20,}\b"),
    re.compile(rb"\bAIzaSy[A-Za-z0-9_-]{20,}\b"),
    re.compile(rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"),
)


def scan_blob(path, blob, location):
    findings = []
    if forbidden_path(path):
        findings.append(f"{location}: prohibited credential/environment path {path!r}")
    if any(pattern.search(blob) for pattern in SECRET_PATTERNS):
        findings.append(f"{location}: possible credential in {path!r} (value redacted)")
    return findings


def nul_paths(raw):
    return [part.decode("utf-8", "surrogateescape") for part in raw.split(b"\0") if part]


def scan_staged():
    findings = []
    for path in nul_paths(git("diff", "--cached", "--name-only", "-z", "--diff-filter=ACMRT")):
        findings.extend(scan_blob(path, git("show", f":{path}"), "staged"))
    return findings


def scan_tracked():
    findings = []
    for path in nul_paths(git("ls-files", "-z")):
        source = pathlib.Path(path)
        if source.is_file() and not source.is_symlink():
            findings.extend(scan_blob(path, source.read_bytes(), "working tree"))
    return findings


def scan_range(revision_range):
    findings = []
    for commit in git("rev-list", "--reverse", revision_range).decode().splitlines():
        paths = git("diff-tree", "--root", "-m", "--no-commit-id", "--name-only", "-r", "-z",
                    "--diff-filter=ACMRT", commit)
        for path in nul_paths(paths):
            findings.extend(scan_blob(path, git("show", f"{commit}:{path}"), commit[:12]))
    return findings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--staged", action="store_true")
    mode.add_argument("--tracked", action="store_true")
    mode.add_argument("--range", dest="revision_range")
    args = parser.parse_args()
    try:
        if args.staged:
            findings = scan_staged()
        elif args.tracked:
            findings = scan_tracked()
        else:
            findings = scan_range(args.revision_range)
    except (OSError, subprocess.CalledProcessError) as error:
        print(f"Secret check could not complete: {type(error).__name__}", file=sys.stderr)
        return 2
    if findings:
        print("Secret check failed:\n" + "\n".join(sorted(set(findings))), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
