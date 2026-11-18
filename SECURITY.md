# Security policy

## Supported code

Cyferion has no published stable release or long-term support series. Security maintenance targets the current `main` application baseline. Older snapshots and the removed legacy deployment layout are unsupported. Package manifest versions are not a release-support promise.

## Reporting a vulnerability

Use GitHub's [private vulnerability reporting form](https://github.com/pendantbear3467/Cyferion/security/advisories/new) when it is available to you. Its availability depends on repository settings and your access. If it is unavailable, contact a repository maintainer through an existing private channel to arrange a secure report. Do not post credentials, private user data, or an exploitable vulnerability in a public issue.

Include the affected commit, the component/configuration involved, a minimal reproduction, expected impact, and any relevant logs with tokens and personal data removed. Do not test against an environment you are not authorized to access. Maintainers have not published an acknowledgement or remediation SLA.

## Deployment requirements

- Use a stable API/chat signing key of at least 32 characters, exact HTTPS frontend origins, and secure cookies in production.
- Keep API, chat, and database ports private. Only the designated ingress may supply trusted forwarded headers.
- Keep monitoring local or behind a separately managed access boundary. A protected React page is not protection for a monitoring service.
- Store secrets outside source control. Git hooks and scanners reduce accidental exposure but are not an authorization boundary or an exhaustive guarantee.
- Back up PostgreSQL before schema/application upgrades, restrict access to dumps, and verify restoration in an isolated environment.
- Re-audit dependencies and built images regularly. Passing installation, syntax, lint, and build checks does not establish production security.

Executable local hooks check staged blobs and each commit in outgoing history without printing credential values. CI also runs a pinned, checksum-verified MIT Gitleaks CLI history scan. Hook/CI files do not enable GitHub required checks, private reporting, or production protections; repository settings and deployed configuration must be verified separately.

## Session and chat boundaries

The API stores revocable sessions. Logout revokes the current session; a password change revokes all sessions. The first upgrade from the former stateless JWT implementation invalidates existing login cookies and requires users to sign in again; new sessions are backed by database records.

The chat service accepts authenticated, short-lived API tickets. It is one shared text room, with no private channels or durable history. Do not transmit sensitive material on the assumption that room conversations are private. Connection/message limits complement ingress controls and abuse monitoring. Authentication is checked when the socket connects; already-open chat sockets are not synchronously revoked by API logout/password changes. A one-hour maximum connection lifetime bounds that window and requires a fresh authenticated connection.

## Known product limits

OAuth, MFA, password-reset email, account export/deletion, automated hosting/billing, and Terra are unavailable. Stored preference flags are not a complete consent-management or data-retention system. Review actual behavior and user-facing policy before enabling new data collection or external integrations.

The recovery implementation does not prove that an existing deployment has adopted these settings, that old exposed credentials have been rotated, or that a historical compromise has been ruled out. Operational remediation must be verified separately.
