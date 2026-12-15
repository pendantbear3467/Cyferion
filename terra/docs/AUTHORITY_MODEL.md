# Terra Authority Model

Terra has a single owner API credential for the current milestone. Device credentials authenticate telemetry only and cannot access owner APIs.

Repository operations require the owner bearer credential. Registration is also restricted by configured approved local roots or an explicit GitHub repository allowlist. Unknown or malformed requests are denied. Repository content is untrusted and cannot grant policy or execution capabilities.

Repository analysis has no command-execution interface. Fixed read-only Git operations and bounded filesystem reads are permitted.
