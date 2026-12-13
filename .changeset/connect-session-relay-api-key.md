---
"@firela/billclaw-core": minor
"@firela/billclaw-cli": minor
---

Send `Authorization: Bearer <relay.apiKey>` when creating a relay connect session (`POST /api/connect/session`).

- **Breaking (`@firela/billclaw-core`)**: `initiateRelayAuth(relayBaseUrl, provider, apiKey, codeChallenge, logger?)` and `initiateGmailRelayAuth(relayBaseUrl, apiKey, codeChallenge, logger?)` now require `apiKey` (matching `refreshTokenViaRelay` / `refreshGmailTokenViaRelay`).
- **CLI (`@firela/billclaw-cli`)**: `billclaw connect gmail` reads `relay.apiKey`, fails before opening the browser when unset, and passes the key on session creation.
