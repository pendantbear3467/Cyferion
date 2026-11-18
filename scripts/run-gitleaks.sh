#!/usr/bin/env bash
set -euo pipefail

# The MIT CLI does not post PR comments, upload artifacts, or require a token.
# Update the version and independently verified release checksum together.
if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo "This installer supports Linux x86_64; use the official CLI on other platforms." >&2
  exit 2
fi
scanner_version=8.30.1
scanner_checksum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
scanner_directory="$(mktemp -d)"
trap 'rm -rf "$scanner_directory"' EXIT
scanner_archive="$scanner_directory/gitleaks.tar.gz"
curl --fail --silent --show-error --location \
  "https://github.com/gitleaks/gitleaks/releases/download/v${scanner_version}/gitleaks_${scanner_version}_linux_x64.tar.gz" \
  --output "$scanner_archive"
printf '%s  %s\n' "$scanner_checksum" "$scanner_archive" | sha256sum --check --status
tar -xzf "$scanner_archive" -C "$scanner_directory" gitleaks
"$scanner_directory/gitleaks" git --redact --no-banner
