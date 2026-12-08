**Author:** Grok.

# Recent MFA contract for administrator step-up

`verifySupabaseStepUpToken` requires a provider-accepted `aal2` access token containing a recent, documented TOTP MFA event. A fresh JWT issuance time, a fresh password/social/SSO sign-in, or an `auth_time` claim without documented MFA semantics cannot satisfy this requirement. Missing evidence fails closed.

## Provider evidence and supported method

Supabase's MFA guide explicitly describes the access-token `amr` claim as an array of methods the user has used. Its FAQ “How do I check when a user went through MFA?” gives `{"method":"totp","timestamp":1666086056}` as a TOTP MFA event and identifies `totp` as “a TOTP additional factor.” Password, OAuth, SAML SSO and generic OTP are described as sign-in methods, not unambiguous additional-factor events. The guide separately defines `aal2` as a session whose identity was additionally verified with a second factor; assurance level alone supplies no event-age guarantee. [1]

The JWT reference defines `iat` as the Unix timestamp when the token was issued and AMR as optional method/timestamp records. It does not document `auth_time` as the time of a fresh MFA verification. Consequently, neither claim is a substitute for an actual MFA AMR event. [2]

The recent-MFA method allowlist is exactly the case-sensitive string `totp`. It does not accept guessed historical fixture spellings such as `mfa/totp` or `mfa/_totp`, arbitrary `mfa/` prefixes, or generic `otp`. Supabase documents phone MFA support, but the consulted MFA guide does not supply an unambiguous phone-MFA AMR identifier suitable for this stricter event contract. Phone MFA and other factors are therefore unsupported for this application's recent-MFA verification until an explicit official claim contract, reviewed implementation and integration evidence support them. [1]

## Local fail-closed verification

The existing fixed-project Auth `/user` validation completes before any decoded claim can authorize step-up. The provider request still has its existing timeout, disabled redirects and bounded bearer length. Local issuer, authenticated audience/role, UUID subject/session, subject-to-provider-user equality, non-anonymous identity, expiry and `aal2` checks remain unchanged. Supabase's JWT reference likewise requires signature validation before trusting claims. [2]

The AMR value must be an array of records whose `method` is a string and whose `timestamp` is a finite number. Missing, empty or malformed AMR cannot supply MFA evidence. Non-TOTP methods are ignored for freshness, even when they are more recent than MFA. A qualifying TOTP timestamp must be nonnegative epoch seconds and must not be in the future relative to the verification clock. An invalid or future TOTP event rejects the bearer rather than hiding beside a valid event. There is no MFA clock-skew allowance and no string-to-number coercion.

The latest valid TOTP event, independent of array order, must have an age between zero and `STEP_UP_MAX_AGE_SECONDS` inclusive. The existing maximum remains 300 seconds. Millisecond timestamps, stale events, negative values, numeric overflow and future timestamps fail. The existing `issuedAt` return field now explicitly means the qualifying MFA event time, not JWT issuance time.

The application still independently requires the current authorized actor and durable application session, maps the provider identity/session to the acting operator, and applies action/resource permissions. The verifier creates no durable session and stores or returns no bearer. Existing step-up windows remain operator/session-bound, limited to their original actions, duration and use count. A refused presented token cannot fall back to a window. Supabase-to-application session exchange still uses the SDK's unchanged 30-minute maximum and provider-expiry cap; this freshness change neither extends nor replaces those bounds.

## Re-verification and rollout gate

When the required MFA evidence is absent or stale, the client must complete a supported TOTP challenge and verification and present the resulting provider access token. Supabase's TOTP guide documents the Challenge and Verify APIs, verification of the authenticator code and the resulting upgrade to `aal2`. Refreshing a token alone is not the local recent-MFA contract. [3]

Official public documentation was reviewed on 5 December 2026. Local regressions inject synthetic provider acceptance and synthetic JWT payloads; they do not verify signatures, contact an actual Supabase project, inspect deployed Auth hooks or prove real refresh/session semantics. Real provider integration remains **unverified**.

Before rollout, an authorized non-production integration must validate actual signed claim shapes after a successful TOTP challenge, after refresh without another challenge, and after non-MFA sign-in activity. Confirm that the MFA event timestamp advances only with the required additional-factor verification, that stale MFA cannot be refreshed into step-up, and that the existing operator/session/application binding refuses unrelated identities. Review any custom access-token hooks that could alter AMR. Do not log bearer tokens, TOTP codes or raw authentication claims; record only redacted outcomes needed to establish the contract. If the provider lacks the supported evidence, retain rejection and resolve the integration rather than enabling a fallback.

## References

[1]: https://supabase.com/docs/guides/auth/auth-mfa "Supabase Auth multi-factor authentication and MFA event FAQ"
[2]: https://supabase.com/docs/guides/auth/jwt-fields "Supabase JWT Claims Reference"
[3]: https://supabase.com/docs/guides/auth/auth-mfa/totp "Supabase TOTP multi-factor authentication challenge and verification"
