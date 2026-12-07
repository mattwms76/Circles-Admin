// Author: Grok
import * as React from "react";
import { Mail, Save } from "lucide-react";
import type { PlatformSettings } from "@shared/admin";
import { useNavigationBlocker } from "@/admin/navigation-guard";
import { ActionError, PageHeader, PageProps, WriteNotice } from "./shared";
import { WorkflowSettingsPanels } from "@/admin/workflow/WithWorkflow";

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
  const identity = `${data.actor.operatorId ?? data.actor.id}:${data.actor.role}:${data.connection.mode}`;
  const [draftSource, setDraftSource] = React.useState({
    identity,
    settings: data.settings,
  });
  // Synchronize before committing a render, not in a delayed passive effect
  // that can overwrite the operator's first edit after a lazy route mounts.
  if (draftSource.identity !== identity) {
    setDraftSource({ identity, settings: data.settings });
    setDraft(data.settings);
    setFormError("");
    setSaved(false);
  } else if (draftSource.settings !== data.settings) {
    setDraftSource({ identity, settings: data.settings });
    if (JSON.stringify(draft) === JSON.stringify(draftSource.settings)) {
      setDraft(data.settings);
    }
  }
  const isLive = data.connection.mode === "live";
  const liveFeatureControlsLocked =
    isLive && data.featureSettings?.ready !== true;
  const thresholdControlsLocked =
    isLive &&
    (data.reportThresholdReadiness?.ready !== true ||
      data.reportThresholdReadiness.contract !==
        "circles-report-review-threshold-v1");
  const dirty = React.useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(data.settings),
    [data.settings, draft]
  );
  useNavigationBlocker(dirty && !saved);
  const canSave = can("settings.update");
  function update<K extends keyof PlatformSettings>(
    key: K,
    value: PlatformSettings[K]
  ) {
    if (
      !canSave ||
      (key === "reportThreshold" && thresholdControlsLocked) ||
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
      return "Maximum upload size must be an integer between 1 and 20 MiB.";
    if (
      !thresholdControlsLocked &&
      (!Number.isInteger(draft.reportThreshold) ||
        draft.reportThreshold < 1 ||
        draft.reportThreshold > 100)
    )
      return "Report threshold must be an integer between 1 and 100.";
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
        reportThreshold: thresholdControlsLocked
          ? data.settings.reportThreshold
          : draft.reportThreshold,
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
            settings writes.{" "}
            {liveFeatureControlsLocked
              ? "Feature controls are unavailable until the server verifies the reviewed integration."
              : "Feature integration readiness is advisory; each changed feature save requires fresh server checks and step-up authorization."}{" "}
            Settings apply to fresh admissions and upload claim rechecks, not
            cancellation of already admitted work, termination of live sessions,
            or rollback of external storage writes.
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
                  step={1}
                  value={draft.maxUploadMb}
                  disabled={liveFeatureControlsLocked || !canSave}
                  onChange={event =>
                    update("maxUploadMb", Number(event.target.value))
                  }
                />
                <span>MiB</span>
              </span>
              <small className="muted">
                {liveFeatureControlsLocked
                  ? "Unavailable until the reviewed integration is verified by the server."
                  : "Allowed range: integer 1–20 MiB of verified payload bytes."}
              </small>
            </label>
            <label className="field">
              <span className="field-label">Report threshold</span>
              <input
                className="input"
                type="number"
                min={1}
                max={100}
                step={1}
                value={draft.reportThreshold}
                readOnly={thresholdControlsLocked || !canSave}
                aria-readonly={thresholdControlsLocked || !canSave}
                aria-label="Report threshold"
                aria-describedby="report-threshold-help"
                onChange={event =>
                  update("reportThreshold", Number(event.target.value))
                }
              />
              <small className="muted" id="report-threshold-help">
                {thresholdControlsLocked
                  ? "Threshold editing is unavailable until the server verifies its independent reader and permissions. "
                  : isLive
                    ? "Each threshold change requires fresh server checks and authenticated step-up. "
                    : "Demo threshold changes do not apply to source reports. "}
                Integer 1–100 unique current reports flags open cases for human
                review only. No automatic removal, takedown or suspension; final
                decisions never reopen.
              </small>
            </label>
          </div>
          <div className="divider" />
          <div className="toggle-list">
            <label className="switch-field">
              <span>
                <strong>Open registrations</strong>
                <small>
                  Admit first source-account allocations; existing sign-in is
                  unchanged.
                </small>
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
                <small>
                  Admit eligible live discovery and lifecycle operations; this
                  switch does not terminate rooms.
                </small>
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
                  Deny fresh social mutation, feature, upload and live
                  admissions in integrated consumers.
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
      <WorkflowSettingsPanels />
    </>
  );
};

export { SettingsPage };
