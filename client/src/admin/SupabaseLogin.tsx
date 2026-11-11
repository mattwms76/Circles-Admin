import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { LockKeyhole, Loader2, ShieldCheck } from "lucide-react";
import { api } from "./useAdmin";
import {
  completeBrowserAuthIntent,
  authIntentCurrent,
  authIntentHeaders,
  beginBrowserAuthIntent,
  cancelBrowserAuthIntent,
  type BrowserAuthIntent,
} from "./auth-intent";

const LEGACY_AUTH_STORAGE_KEY = "manus-cookie";

export const MEMORY_AUTH_OPTIONS = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
} as const;

type PublicAuthConfig = {
  enabled: boolean;
  url: string | null;
  publishableKey: string | null;
  requireMfa: true;
};
type Factor = { id: string; label: string };

function removeLegacyAuthStorage() {
  try {
    sessionStorage.removeItem(LEGACY_AUTH_STORAGE_KEY);
  } catch {
    /* The cookie-backed session remains authoritative. */
  }
}

export default function SupabaseLogin({
  onSuccess,
  onBegin = beginBrowserAuthIntent,
}: {
  onSuccess: () => Promise<void>;
  onBegin?: () => Promise<BrowserAuthIntent>;
}) {
  const [config, setConfig] = useState<PublicAuthConfig | null>(null);
  const [configError, setConfigError] = useState(false);
  const [configAttempt, setConfigAttempt] = useState(0);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [factors, setFactors] = useState<Factor[]>([]);
  const [factorId, setFactorId] = useState("");
  const [step, setStep] = useState<"password" | "mfa" | "enroll">("password");
  const [qr, setQr] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const client = useRef<SupabaseClient | null>(null);
  const epoch = useRef(0);
  const mounted = useRef(true);
  const intent = useRef<BrowserAuthIntent | null>(null);

  useEffect(() => {
    mounted.current = true;
    setConfigError(false);
    // Scrub the retired entry before config or sign-in traffic; it is never read.
    removeLegacyAuthStorage();
    const controller = new AbortController();
    void api<PublicAuthConfig>("/api/admin/supabase/config", {
      signal: controller.signal,
    })
      .then(next => {
        if (mounted.current) setConfig(next);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setConfigError(true);
          setError("Supabase sign-in is not available yet.");
        }
      });
    return () => {
      mounted.current = false;
      epoch.current++;
      if (intent.current) cancelBrowserAuthIntent(intent.current);
      intent.current = null;
      controller.abort();
      client.current?.auth.stopAutoRefresh();
      // Do not sign the provider out here: that would invalidate a just-issued
      // admin session. No token/refresh token is written to browser storage.
      client.current = null;
    };
  }, [configAttempt]);

  async function exchange(accessToken: string, activeEpoch: number) {
    if (!mounted.current || activeEpoch !== epoch.current) return;
    const activeIntent = intent.current;
    if (!activeIntent || !authIntentCurrent(activeIntent))
      throw new Error("Sign-in was canceled. Start a new attempt.");
    await api("/api/admin/supabase/session", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-circles-admin": "1",
        ...authIntentHeaders(activeIntent),
      },
      body: JSON.stringify({ accessToken }),
    });
    accessToken = "";
    if (!authIntentCurrent(activeIntent))
      throw new Error("Sign-in was canceled. Start a new attempt.");
    if (!mounted.current || activeEpoch !== epoch.current) return;
    client.current?.auth.stopAutoRefresh();
    // The supported local signOut scope also revokes the current provider
    // session remotely; do not call it on successful exchange. Remove all
    // component references and SDK refresh/visibility listeners instead.
    client.current = null;
    setPassword("");
    setCode("");
    setQr("");
    completeBrowserAuthIntent(activeIntent);
    intent.current = null;
    await onSuccess();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !config?.enabled || !config.url || !config.publishableKey)
      return;
    const activeEpoch = ++epoch.current;
    setBusy(true);
    setError("");
    try {
      if (step === "password") {
        intent.current = await onBegin();
        if (
          !mounted.current ||
          activeEpoch !== epoch.current ||
          !authIntentCurrent(intent.current)
        )
          return;
        client.current?.auth.stopAutoRefresh();
        client.current = null;
        const authClient = createClient(config.url, config.publishableKey, {
          auth: MEMORY_AUTH_OPTIONS,
        });
        client.current = authClient;
        const result = await authClient.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (result.error || !result.data.session)
          throw new Error(
            "Sign-in was not accepted. Check your credentials or contact the owner."
          );
        if (!mounted.current || activeEpoch !== epoch.current) {
          authClient.auth.stopAutoRefresh();
          return;
        }
        setPassword("");
        const assurance =
          await authClient.auth.mfa.getAuthenticatorAssuranceLevel();
        if (assurance.error)
          throw new Error("Could not verify the account’s MFA status.");
        if (assurance.data.currentLevel === "aal2") {
          await exchange(result.data.session.access_token, activeEpoch);
          return;
        }
        const available = await authClient.auth.mfa.listFactors();
        if (available.error)
          throw new Error(
            "Could not load the account’s authenticator factors."
          );
        if (!mounted.current || activeEpoch !== epoch.current) return;
        const choices = available.data.totp
          .filter(factor => factor.status === "verified")
          .map(factor => ({
            id: factor.id,
            label: factor.friendly_name || "Authenticator",
          }));
        setFactors(choices);
        setFactorId(choices[0]?.id ?? "");
        setStep(choices.length ? "mfa" : "enroll");
      } else {
        if (!client.current || !factorId || !/^\d{6}$/.test(code))
          throw new Error("Enter the six-digit authenticator code.");
        const result = await client.current.auth.mfa.challengeAndVerify({
          factorId,
          code,
        });
        if (result.error || !result.data.access_token)
          throw new Error(
            "The code was not accepted. Try a fresh code from your authenticator."
          );
        await exchange(result.data.access_token, activeEpoch);
      }
    } catch (failure) {
      if (mounted.current && activeEpoch === epoch.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Administrator sign-in was not accepted."
        );
    } finally {
      if (mounted.current && activeEpoch === epoch.current) setBusy(false);
    }
  }

  async function enroll() {
    if (!client.current || busy) return;
    const activeEpoch = ++epoch.current;
    setBusy(true);
    setError("");
    try {
      const result = await client.current.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "Circles Admin",
        issuer: "Circles Admin",
      });
      if (result.error)
        throw new Error(
          "Authenticator enrollment could not start. Contact the account owner if a pending factor already exists."
        );
      if (!mounted.current || activeEpoch !== epoch.current) return;
      const image = result.data.totp.qr_code;
      if (image.startsWith("data:image/svg+xml")) setQr(image);
      else if (image.trim().startsWith("<svg"))
        setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(image)}`);
      else throw new Error("The authenticator QR code was unavailable.");
      setFactorId(result.data.id);
      setStep("mfa");
    } catch (failure) {
      if (mounted.current && activeEpoch === epoch.current)
        setError(
          failure instanceof Error
            ? failure.message
            : "Authenticator setup failed."
        );
    } finally {
      if (mounted.current && activeEpoch === epoch.current) setBusy(false);
    }
  }

  async function restart() {
    epoch.current++;
    if (intent.current) cancelBrowserAuthIntent(intent.current);
    intent.current = null;
    const previous = client.current;
    client.current = null;
    previous?.auth.stopAutoRefresh();
    setPassword("");
    setCode("");
    setQr("");
    setFactors([]);
    setFactorId("");
    setStep("password");
    setError("");
    setBusy(false);
    // User-requested cancellation ends this transient provider login only.
    await previous?.auth.signOut({ scope: "local" }).catch(() => undefined);
  }

  return (
    <div className="supabase-login">
      <h3>
        <ShieldCheck size={17} /> Supabase administrator sign-in
      </h3>
      <p className="page-note">
        Only an existing account explicitly linked by the database owner can
        enter. Authenticator MFA is required; signing up does not grant an admin
        role.
      </p>
      {!config?.enabled && (
        <p className="source-note">
          {config
            ? "Not activated: configure the dedicated database connection, public Supabase key and reviewed security migration."
            : configError
              ? "Supabase sign-in configuration could not be loaded."
              : "Checking Supabase sign-in configuration…"}
          {configError && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setError("");
                setConfigAttempt(value => value + 1);
              }}
            >
              Retry configuration
            </button>
          )}
        </p>
      )}
      <form onSubmit={event => void submit(event)}>
        {step === "password" ? (
          <>
            <label className="field">
              <span className="field-label">Administrator email</span>
              <input
                className="input"
                type="email"
                autoComplete="username"
                required
                maxLength={320}
                value={email}
                onChange={event => setEmail(event.target.value)}
                disabled={busy || !config?.enabled}
              />
            </label>
            <label className="field">
              <span className="field-label">Password</span>
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={event => setPassword(event.target.value)}
                disabled={busy || !config?.enabled}
              />
            </label>
          </>
        ) : step === "enroll" ? (
          <>
            <p>
              No verified authenticator was found. Setting up one changes your
              Supabase account’s security. Scan the QR code, then verify it
              before entering the admin panel.
            </p>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void enroll()}
            >
              Set up authenticator
            </button>
          </>
        ) : (
          <>
            {qr && (
              <div className="mfa-qr">
                <img
                  src={qr}
                  alt="Scan this temporary MFA enrollment QR code with your authenticator app"
                />
                <p>
                  Scan privately. This account-security QR code is not saved.
                </p>
              </div>
            )}
            {factors.length > 1 && (
              <label className="field">
                <span className="field-label">Authenticator</span>
                <select
                  className="input"
                  value={factorId}
                  onChange={event => setFactorId(event.target.value)}
                  disabled={busy}
                >
                  {factors.map(factor => (
                    <option key={factor.id} value={factor.id}>
                      {factor.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span className="field-label">Six-digit authenticator code</span>
              <input
                className="input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={code}
                onChange={event =>
                  setCode(event.target.value.replace(/\D/g, ""))
                }
                disabled={busy}
              />
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="button-row">
          {step !== "enroll" && (
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy || !config?.enabled}
            >
              {busy ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <LockKeyhole size={15} />
              )}
              {step === "password"
                ? "Continue with Supabase"
                : "Verify & open admin panel"}
            </button>
          )}
          {step !== "password" && (
            <button
              className="btn btn-secondary"
              type="button"
              disabled={busy}
              onClick={() => void restart()}
            >
              Cancel sign-in
            </button>
          )}
        </div>
      </form>
      <p className="page-note">
        Passwords go directly to Supabase. Provider tokens stay in memory; this
        panel uses a short-lived HttpOnly application cookie after server
        verification.
      </p>
    </div>
  );
}
