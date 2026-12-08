**Author:** Grok.

# Proxy identity and public admission contract

This is the source contract for AUD-07/AUD-08 remediation. It is not proof that any production gateway, provider or network restriction is configured. No production configuration was changed by this remediation.

## Disabled-by-default forwarding identity

By default, authentication admission uses the canonical accepted socket IP and ignores all forwarding headers. The obsolete `CIRCLES_ADMIN_TRUSTED_PROXY=true` flag grants **no** forwarding-header authority. Do not set Express `trust proxy` to `true`, an arbitrary numeric hop count or a permissive function to bypass this contract. `req.ip`, request Host and forwarded protocol headers do not define this identity.

To enable a reviewed proxy topology, configure **both**:

- `CIRCLES_ADMIN_TRUSTED_PROXY_IPS`: comma-separated literal IP addresses of all permitted immediate and intermediate proxies (maximum 32). No CIDRs, hostnames, zones, ports, wildcards or trust-all values are accepted.
- `CIRCLES_ADMIN_TRUSTED_PROXY_HOPS`: the exact number of IP entries in the final `X-Forwarded-For` chain, from 1 through 8.

Partial or malformed configuration fails application creation instead of widening trust. IPv4-mapped IPv6 and ordinary IPv4 addresses share one identity; IPv6 is compressed and lowercased. Invalid client literals are not accepted as identity. Exact socket IPs must be kept in sync with the approved gateway addresses; address drift must fail closed, not trigger a permissive fallback.

In enabled proxy mode, protected authentication routes reject a socket not on the explicit list, a missing/oversized forwarding header, an invalid IP, an unexpected entry count or an untrusted intermediate IP with a generic 403 **before parsing or provider work**. They do not derive a client from a rejected chain. With proxy mode disabled, direct sockets remain supported under the small direct-peer quota.

For a typical single proxy (`HOPS=1`), the final header must contain exactly the browser client's IP, and the socket must be the configured proxy IP. The public edge must **overwrite** inbound `X-Forwarded-For`, not preserve a client-supplied prefix. An appending one-hop proxy is intentionally incompatible with this exact-chain contract.

For a reviewed two-hop topology (`HOPS=2`), the header is `client-ip, edge-proxy-ip` and the socket is the final internal proxy IP. The public edge overwrites any inbound forwarding header with its observed client IP; internal hops may append only their observed, trusted upstream proxy IP. All intermediate and socket IPs must be on the explicit list. Alternate paths with a shorter chain are rejected; review each route to the origin rather than assuming a hop count is safe.

## Origin and edge restrictions

Before enabling proxy identity, the operator must confirm firewall/security-group/private-network restrictions blocking public direct-origin access, an edge-only listener or equivalent network policy, and header overwrite on **every** public ingress. Application rejection on the protected auth paths is defense in depth; it is not a replacement for blocking direct origin access to all routes. Setting these variables is not itself evidence of header overwrite or origin isolation. If untrusted traffic can reach a trusted proxy and control its final header, it can lie about client identity: source IP trust alone cannot repair that topology.

Use exact configured browser origins and the existing custom-header/JSON requirements independently. A trusted client IP grants no actor, session, MFA or resource authority. Proxy identity must not relax signature verification, durable session revocation, Origin checks, role checks or resource authorization.

## Authentication admission layers

One outer gate is mounted before parsers and validation on `/api/admin/supabase/session`, `/api/admin/supabase/verify`, `/api/oauth/callback` and `/api/auth/session`, including preflights and invalid methods on those mounted paths. `clientAddress` reuses its exact canonical decision downstream, including the gate's fixed configuration. The presented-token verification path participates in the same process work bound rather than becoming a parallel provider-work escape.

Default fixed-window limits, per process:

| Limit                                              |       Default |
| -------------------------------------------------- | ------------: |
| Concurrent parsing/route/provider admission        |             8 |
| Direct/untrusted socket-peer attempts per minute   |            10 |
| Genuine trusted-proxy client attempts per minute   |            30 |
| Trusted proxy socket aggregate attempts per minute |           300 |
| All admitted authentication attempts per minute    |           600 |
| Tracked socket peers / trusted clients             | 1,024 / 1,024 |

The downstream provider-exchange limiter retains 30 attempts per client per minute, eight in-flight exchanges and 1,024 tracked clients. The outer limiter charges cheap invalid-origin/state, malformed-body and preflight requests, so these cannot create unbounded parser/provider admission. However, a trusted TLS proxy no longer has a ten-attempt budget for the whole console: clients have separate quotas and a substantially larger but finite proxy aggregate. Thirty invalid attempts from client A cannot exhaust client B's per-client quota. Exhausting the larger aggregate can still deny work temporarily; it is an intentional final process bound, not a claim of perfect availability under attack.

When maps fill, new identities are rejected instead of evicting existing active-window quotas. Expired windows are reclaimed on admission. All limit overrides require positive safe integers. No timers or unbounded identity maps are introduced. Aggregate and concurrency rejections return a generic 429 with `Retry-After` and `Cache-Control: no-store`.

`withAuthAdmissionWork` tracks the complete async provider/verification chain. Response finish, disconnect, abort and error return a slot only if no tracked work is active; active provider work releases exactly once after resolution or rejection. Routes must call this wrapper **before the first await** of provider work. A client disconnect is not provider cancellation and must not create a fresh concurrency slot while the old operation is still executing.

## Public CSP diagnostic bounds

The unauthenticated POST `/api/csp-report` route is registered **before** the generic 1 MB API parser. It uses its own uncompressed JSON parser with a **16 KiB** raw-body limit, including chunked delivery; inflation is disabled. The pre-parser gate also checks a supplied oversized content length, counts malformed/oversized deliveries, caps concurrent parsing at four and keeps at most 1,024 socket peers. Forwarding headers cannot partition its socket quotas. CSP delivery is diagnostic only, not administrative database audit history.

Normal report-uri objects, Reporting API top-level arrays and the existing `{body: [...]}` wrapper remain supported. Arrays contain at most ten records; unknown non-CSP Reporting API types are ignored. Malformed bodies return sanitized 400, excessive parser/batch/encoded per-request log size returns sanitized 413, unsupported compression returns sanitized 415, and exhausted admission/log budgets return 429. Successful/empty supported batches return 204 without retries being requested. All responses are no-store and never echo rejected content or parser stacks.

A successful nonempty delivery emits one structured `CSP-REPORT {"reports":[...]}` warning, not an arbitrary warning for each input record. Only allowlisted scalar fields reach that object; strings are limited to 256 characters and nested values are not recursively stringified. JSON escapes CR/LF/C0; DEL/C1 and Unicode line/paragraph separators are also escaped, so client controls cannot create apparent additional plain-text log lines. The collector must preserve the JSON string rather than unescaping it into multiline display/storage.

| CSP limit, per process                                       |             Default |
| ------------------------------------------------------------ | ------------------: |
| Records / encoded logged bytes per request                   |          10 / 8 KiB |
| Requests / records / encoded logged bytes per socket minute  |    60 / 60 / 32 KiB |
| Requests / records / encoded logged bytes per process minute | 600 / 600 / 256 KiB |

Byte budgets include the prefix, JSON framing and terminating newline. Oversized or over-budget deliveries produce no diagnostic warning, rather than partially logging an amplified batch. Expired state is reclaimed without an interval timer. Since CSP uses socket aggregates, a common proxy may exhaust diagnostic delivery; loss of diagnostics must not be mistaken for successful CSP enforcement or application audit evidence.

## Required real integration evidence

Local tests use finite loopback HTTP listeners, synthetic forwarding addresses and deferred fake provider work. They establish middleware/parser behavior, not a signed provider exchange or deployed network topology. Before rollout, record actual immediate/intermediate socket addresses; test client A/B isolation through the **real** TLS proxy; prove malicious inbound XFF is overwritten, direct origin access is blocked and all alternate ingress paths obey the exact chain; verify configured Origins, cookie behavior and CORS/preflight behavior; and exercise legitimate concurrent sign-in plus disconnects with approved non-production provider accounts.

Configure and prove public-edge body/header/time limits, per-client rate limiting, aggregate admission and connection/slow-body timeouts. These process-local counters do **not** impose a fleet-wide quota: with N replicas the admitted aggregate can approach N times the process budget, and client attempts can be distributed among replicas. Enforce reviewed distributed/client limits at the edge if required; validate replica routing and NAT/shared-client effects. Confirm the log collector's framing and storage limits without delivering a real alert webhook. Neither passing tests nor this document certifies production/provider/edge readiness.
