# Terra integration requirements

## Current state

Terra means the proposed Cyferion website chatbot. This repository contains documentation only: no Terra source, model/provider client, API, service, UI, conversation storage, or integration tests. Earlier notes say the code exists separately in a PyCharm project; its availability, language, license, dependencies, and readiness have not been verified.

No Terra feature is enabled or deployed by the recovery changes. The `services/tools/mcp/openai-terra` folder is a placeholder, not an MCP server or a working OpenAI integration. MCP is unnecessary unless a concrete tool-interoperability requirement calls for it.

## Source and product discovery

Before implementing an adapter, obtain and review:

- External source/revision, license, reproducible dependencies, runtime, tests, and model/provider requirements.
- Existing endpoints and authentication, if any; whether responses must stream; expected request/response size and latency.
- Intended users, supported tasks, success criteria, content limitations, and escalation/error behavior.
- Data sent to providers, regional/privacy requirements, conversation ownership, retention/deletion, and logging policy.
- Expected usage, concurrency, latency, token/cost budget, quotas, and operational ownership.

Allow roughly two to five working days for this discovery once the source is available. Estimate implementation after reviewing the result; a placeholder README cannot establish integration readiness.

## Intended topology

```text
Browser → Cyferion API → internal Terra service → approved model/provider
```

Use the actual API directory `Cyferion.tech/services/BACKEND-JS` and frontend directory `Cyferion.tech/services/frontend-react`. A production Terra application belongs in its own application/service directory, with its own reproducible build. Tooling documentation should not become the runtime service accidentally.

The frontend should call a Cyferion API adapter using the existing session and CSRF protections. Keep provider credentials and internal service authentication on the server. The adapter must check conversation ownership and authorization before forwarding requests; the model must not make access-control decisions.

## Minimum interface decisions

Agree and document a small versioned contract before code is written:

| Concern | Required decision |
| --- | --- |
| Request | Message/conversation input, input limits, authenticated user context |
| Response | Reply representation, streaming if needed, completion/cancellation behavior |
| Errors | Validation, unavailable-provider, timeout, quota, and retry behavior |
| Service access | Internal authentication, health/readiness endpoints, network boundary |
| State | Conversation ownership, persistence, retention, deletion, concurrent requests |
| Operations | Timeouts, bounded concurrency, token/cost caps, redacted observability |

Do not infer an API or wire format from the existing room-chat protocol. Text chat is a separate service with different state and authorization requirements.

## Integration sequence

1. Make the reviewed Terra source reproducible and testable in isolation.
2. Add a narrow authenticated API adapter with validation, ownership checks, bounded work, and clear failure behavior.
3. Add a minimal frontend experience that explains data use and handles cancellation/errors.
4. If tools/private data are involved, enforce explicit allowlists and authorization outside the model. Treat retrieved/user-provided material as untrusted data.
5. Test cross-user isolation, provider failures, timeouts, quotas, cancellation, log redaction, and a small response-quality evaluation set.
6. Keep the feature disabled until the baseline application, security checks, operational owner, and approved rollout are ready.
