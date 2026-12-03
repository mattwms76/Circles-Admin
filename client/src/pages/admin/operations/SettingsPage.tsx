import * as React from "react";
import { Mail, Save } from "lucide-react";
import type { PlatformSettings } from "@shared/admin";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ActionError, PageHeader, PageProps, WriteNotice } from "./shared";

const SettingsPage = ({
  data,
  can,
  runAction,
  busy,
  error,
}: Omit<PageProps, "search">) => {
  const [draft, setDraft] = React.useState<PlatformSettings>(data.settings);
  const [formError, setFormError] = React.useState("");
  const [saved, setSaved] = React.useState(false);
  const isLive = data.connection.mode === "live";
  const liveFeatureControlsLocked = isLive;
  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(data.settings),
    [data.settings, draft]
  );
  React.useEffect(() => {
    setDraft(data.settings);
    setFormError("");
    setSaved(false);
  }, [data.actor.id, data.connection.mode]);
  React.useEffect(() => {
    if (!dirty) setDraft(data.settings);
  }, [data.settings, dirty]);
  const [leaveTarget, setLeaveTarget] =
    React.useState<HTMLAnchorElement | null>(null);
  const approvedLeave = React.useRef<HTMLAnchorElement | null>(null);
  React.useEffect(() => {
    if (!dirty || saved) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const leave = (event: MouseEvent) => {
      const link =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (
        !link ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const destination = new URL(
        link.getAttribute("href")!,
        window.location.href
      );
      if (destination.pathname === window.location.pathname) return;
      if (approvedLeave.current === link) {
        approvedLeave.current = null;
        return;
      }
      // Hold the navigation and ask in the app's own dialog. Native prompts cannot be styled, do
      // not follow the focus trap, and read differently from every other confirmation here.
      event.preventDefault();
      event.stopPropagation();
      setLeaveTarget(link as HTMLAnchorElement);
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", leave, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", leave, true);
    };
  }, [dirty, saved]);
  const canSave = can("settings.update");
  function update<K extends keyof PlatformSettings>(
    key: K,
    value: PlatformSettings[K]
  ) {
    if (
      !canSave ||
      key === "reportThreshold" ||
      (liveFeatureControlsLocked &&
        [
          "registrationsOpen",
          "circleCreationEnabled",
          "liveStreamingEnabled",
          "maintenanceMode",
          "maxUploadMb",
        ].includes(key))
    )
      return;
    setSaved(false);
    setDraft(current => ({ ...current, [key]: value }));
  }
  function validate() {
    if (!draft.appName.trim()) return "Enter an application name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.supportEmail.trim()))
      return "Enter a valid support email address.";
    if (
      !Number.isInteger(draft.maxUploadMb) ||
      draft.maxUploadMb < 1 ||
      draft.maxUploadMb > 20
    )
      return "Maximum upload size must be between 1 and 20 MB.";
    return "";
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const validation = validate();
    if (validation) {
      setFormError(validation);
      return;
    }
    try {
      const value: PlatformSettings = {
        ...draft,
        appName: draft.appName.trim(),
        supportEmail: draft.supportEmail.trim(),
        description: draft.description.trim(),
        reportThreshold: data.settings.reportThreshold,
      };
      if (liveFeatureControlsLocked) {
        value.registrationsOpen = data.settings.registrationsOpen;
        value.circleCreationEnabled = data.settings.circleCreationEnabled;
        value.liveStreamingEnabled = data.settings.liveStreamingEnabled;
        value.maintenanceMode = data.settings.maintenanceMode;
        value.maxUploadMb = data.settings.maxUploadMb;
      }
      await runAction({
        type: "settings.update",
        value,
        note: "Platform configuration updated.",
      });
      setFormError("");
      setDraft(value);
      setSaved(true);
    } catch {
      /* shared action error is visible above the form */
    }
  }
  return (
    <>
      <section className="panel operations-page">
        <PageHeader
          title="Settings"
          description="Configure platform-wide operational preferences."
          data={data}
        />
        <WriteNotice data={data} canWrite={canSave} />
        <ActionError error={error} />
        {isLive ? (
          <p className="page-note">
            Branding fields remain available when this connection permits
            settings writes. Feature controls are locked in live mode until an
            approved app reader is deployed.
          </p>
        ) : (
          <p className="page-note">
            Demo changes are written to the demo workspace only.
          </p>
        )}
        <form className="settings-form" onSubmit={submit}>
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Application name</span>
              <input
                className="input"
                readOnly={!canSave}
                value={draft.appName}
                maxLength={100}
                onChange={event => update("appName", event.target.value)}
                required
              />
            </label>
            <label className="field">
              <span className="field-label">Support email</span>
              <span className="input-with-icon">
                <Mail aria-hidden="true" size={16} />
                <input
                  className="input"
                  type="email"
                  readOnly={!canSave}
                  value={draft.supportEmail}
                  maxLength={254}
                  onChange={event => update("supportEmail", event.target.value)}
                  required
                />
              </span>
            </label>
            <label className="field field-wide">
              <span className="field-label">Platform description</span>
              <textarea
                className="input"
                rows={3}
                readOnly={!canSave}
                value={draft.description}
                maxLength={500}
                onChange={event => update("description", event.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Maximum upload size</span>
              <span className="input-suffix">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={20}
                  value={draft.maxUploadMb}
                  disabled={liveFeatureControlsLocked || !canSave}
                  onChange={event =>
                    update("maxUploadMb", Number(event.target.value))
                  }
                />
                <span>MB</span>
              </span>
              <small className="muted">
                {liveFeatureControlsLocked
                  ? "Locked in live mode until an approved app reader is deployed."
                  : "Allowed range: 1–20 MB."}
              </small>
            </label>
            <label className="field">
              <span className="field-label">Report threshold</span>
              <input
                className="input read-only-field"
                type="number"
                min={1}
                max={100}
                value={draft.reportThreshold}
                readOnly
                aria-readonly="true"
              />
              <small className="muted">
                Report threshold is not implemented in this console and cannot
                be changed.
              </small>
            </label>
          </div>
          <div className="divider" />
          <div className="toggle-list">
            <label className="switch-field">
              <span>
                <strong>Open registrations</strong>
                <small>Allow new members to create accounts.</small>
              </span>
              <input
                type="checkbox"
                checked={draft.registrationsOpen}
                disabled={liveFeatureControlsLocked || !canSave}
                onChange={event =>
                  update("registrationsOpen", event.target.checked)
                }
              />
              <span aria-hidden="true" />
            </label>
            <label className="switch-field">
              <span>
                <strong>Circle creation</strong>
                <small>Allow members to create new circles.</small>
              </span>
              <input
                type="checkbox"
                checked={draft.circleCreationEnabled}
                disabled={liveFeatureControlsLocked || !canSave}
                onChange={event =>
                  update("circleCreationEnabled", event.target.checked)
                }
              />
              <span aria-hidden="true" />
            </label>
            <label className="switch-field">
              <span>
                <strong>Live streaming</strong>
                <small>Allow eligible members to start broadcasts.</small>
              </span>
              <input
                type="checkbox"
                checked={draft.liveStreamingEnabled}
                disabled={liveFeatureControlsLocked || !canSave}
                onChange={event =>
                  update("liveStreamingEnabled", event.target.checked)
                }
              />
              <span aria-hidden="true" />
            </label>
            <label className="switch-field">
              <span>
                <strong>Maintenance mode</strong>
                <small>
                  Display maintenance handling in integrated clients.
                </small>
              </span>
              <input
                type="checkbox"
                checked={draft.maintenanceMode}
                disabled={liveFeatureControlsLocked || !canSave}
                onChange={event =>
                  update("maintenanceMode", event.target.checked)
                }
              />
              <span aria-hidden="true" />
            </label>
          </div>
          {formError ? (
            <p className="field-error" role="alert">
              {formError}
            </p>
          ) : null}
          {saved ? (
            <p className="page-note" role="status">
              Settings saved. The current connection remains the source of
              truth.
            </p>
          ) : null}
          <div className="dialog-actions">
            {dirty && <span role="status">Unsaved changes</span>}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!dirty || busy}
              onClick={() => {
                setDraft(data.settings);
                setFormError("");
                setSaved(false);
              }}
            >
              Reset changes
            </button>
            <button
              className="btn btn-primary"
              type="submit"
              disabled={busy || !canSave || !dirty}
            >
              <Save aria-hidden="true" size={16} />
              Save settings
            </button>
          </div>
        </form>
      </section>
      <Dialog
        open={leaveTarget !== null}
        onOpenChange={open => {
          if (!open) setLeaveTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unsaved settings?</DialogTitle>
            <DialogDescription>
              Your changes to these settings have not been saved. Leaving now
              discards them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => setLeaveTarget(null)}
            >
              Keep editing
            </button>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => {
                const link = leaveTarget;
                setLeaveTarget(null);
                if (!link) return;
                approvedLeave.current = link;
                link.click();
              }}
            >
              Discard and leave
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export { SettingsPage };
