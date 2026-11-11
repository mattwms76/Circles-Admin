// @vitest-environment jsdom
import { createElement, Fragment } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import type {
  AdminAction,
  AdminSnapshot,
  PlatformSettings,
} from "../../shared/admin";
import { useAdmin } from "../../client/src/admin/useAdmin";
import Operations from "../../client/src/pages/admin/Operations";

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));
const seeds = [0x13579bdf, 0x2468ace0, 0x5eed1234, 0x10203040];
// Report paths are test artifacts only; never assume a particular runner home.
const output = process.env.CIRCLES_SETTINGS_LOAD_REPORT_DIR
  ? join(resolve(process.env.CIRCLES_SETTINGS_LOAD_REPORT_DIR), "frontend")
  : mkdtempSync(join(tmpdir(), "circles-settings-ui-evidence-"));
const metrics = {
  transport:
    "simulated fetch/provider; actual React Operations/useAdmin/useSettingsDraft; no real HTTP or database",
  seeds,
  scenariosStarted: 0,
  scenariosPassed: 0,
  events: 0,
  mockRequests: 0,
  mockFulfilled: 0,
  mockRejected: 0,
  outstanding: 0,
  peakOutstanding: 0,
  workspaceConcurrencyBound: 1,
  mockOutstandingBound: 12,
  allSettledOperations: 0,
  fulfilledOperations: 0,
  rejectedOperations: 0,
  submitEvents: 0,
  refreshClickEvents: 0,
  snapshotEvents: 0,
  consoleErrors: 0,
  consoleWarnings: 0,
  unhandledRejections: 0,
  families: {} as Record<string, number>,
  requestLatencyMs: [] as number[],
  scenarioLatencyMs: [] as number[],
  startedAt: new Date().toISOString(),
};
const started = performance.now();
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return x >>> 0;
  };
}
function fixture(name = "Baseline"): AdminSnapshot {
  return {
    actor: {
      id: "synthetic-account",
      openId: "synthetic-principal",
      operatorId: "synthetic-operator",
      name: "Synthetic",
      role: "owner",
    },
    settings: {
      appName: name,
      supportEmail: "support@example.test",
      description: "Baseline description",
      registrationsOpen: true,
      circleCreationEnabled: true,
      liveStreamingEnabled: true,
      maintenanceMode: false,
      maxUploadMb: 10,
      reportThreshold: 3,
    },
    users: [],
    circles: [],
    posts: [],
    reports: [],
    streams: [],
    team: [],
    audit: [],
    analytics: [],
    totals: null,
    connection: {
      mode: "live",
      ready: true,
      writesReady: true,
      message: "Synthetic only",
    },
  };
}
function response(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as Response;
}
type SettingsAction = Extract<AdminAction, { type: "settings.update" }>;
function asSettings(action: AdminAction): SettingsAction {
  expect(action.type).toBe("settings.update");
  if (action.type !== "settings.update")
    throw new Error("Unexpected action type");
  return action;
}
function normalized(value: PlatformSettings): PlatformSettings {
  return {
    ...value,
    appName: value.appName.trim(),
    supportEmail: value.supportEmail.trim().toLowerCase(),
    description: value.description.trim(),
  };
}
type Request = {
  path: string;
  init?: RequestInit;
  done: boolean;
  resolve: (value: Response) => void;
  reject: (reason: Error) => void;
};
class Transport {
  requests: Request[] = [];
  accounting: Promise<unknown>[] = [];
  constructor(readonly random: () => number) {}
  fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input);
    expect([
      "/api/admin/status",
      "/api/admin/session",
      "/api/admin/snapshot",
      "/api/admin/action",
      "/api/admin/logout",
    ]).toContain(path);
    expect(init?.credentials).toBe("include");
    if (path === "/api/admin/action") {
      expect(init?.method).toBe("POST");
      expect(
        (init?.headers as Record<string, string>)["x-request-id"]
      ).toBeTruthy();
    }
    const at = performance.now();
    metrics.mockRequests++;
    metrics.outstanding++;
    metrics.peakOutstanding = Math.max(
      metrics.peakOutstanding,
      metrics.outstanding
    );
    expect(metrics.outstanding).toBeLessThanOrEqual(
      metrics.mockOutstandingBound
    );
    let resolve!: (value: Response) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<Response>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const request: Request = { path, init, done: false, resolve, reject };
    this.requests.push(request);
    // Attach all-settled accounting immediately, before any deliberate rejection.
    this.accounting.push(
      Promise.allSettled([promise]).then(([outcome]) => {
        metrics.outstanding--;
        metrics.requestLatencyMs.push(performance.now() - at);
        if (outcome.status === "fulfilled") metrics.mockFulfilled++;
        else metrics.mockRejected++;
      })
    );
    // Abort is intentionally ignored, modeling a late transport, not real networking.
    if (path === "/api/admin/status" || path === "/api/admin/logout") {
      request.done = true;
      resolve(
        response(
          path.endsWith("status")
            ? { configured: true, message: "Synthetic" }
            : {}
        )
      );
    }
    return promise;
  };
  pending(path: string) {
    return this.requests.filter(r => r.path === path && !r.done);
  }
  next(path: string) {
    const found = this.pending(path)[0];
    expect(found, `Missing controlled ${path}`).toBeTruthy();
    return found!;
  }
  count(path: string) {
    return this.requests.filter(r => r.path === path).length;
  }
  async settle(
    request: Request,
    payload: unknown,
    status = 200,
    error?: Error
  ) {
    expect(request.done).toBe(false);
    request.done = true;
    metrics.events++;
    await act(async () => {
      for (let i = 0, n = this.random() % 5; i < n; i++)
        await Promise.resolve();
      if (error) request.reject(error);
      else request.resolve(response(payload, status));
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
  }
  async close() {
    // Owned finite promises are always settled even after a failed assertion.
    await act(async () => {
      for (const r of this.requests)
        if (!r.done) {
          r.done = true;
          r.reject(new Error("Owned fixture cleanup"));
        }
      for (let i = 0; i < 12; i++) await Promise.resolve();
      await Promise.allSettled(this.accounting);
    });
  }
}
let currentTransport: Transport | undefined;
let diagnostics: string[] = [];
let settled: Promise<PromiseSettledResult<unknown>[]>[] = [];
function collect<T>(promise: Promise<T>) {
  const accounted = Promise.allSettled([promise]);
  settled.push(accounted);
  void accounted.then(([result]) => {
    metrics.allSettledOperations++;
    if (result.status === "fulfilled") metrics.fulfilledOperations++;
    else metrics.rejectedOperations++;
  });
  return promise;
}
function unhandled() {
  metrics.unhandledRejections++;
}
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  diagnostics = [];
  settled = [];
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    metrics.consoleErrors++;
    diagnostics.push(args.map(String).join(" "));
  });
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    metrics.consoleWarnings++;
    diagnostics.push(args.map(String).join(" "));
  });
  process.on("unhandledRejection", unhandled);
  window.addEventListener("unhandledrejection", unhandled);
});
afterEach(async () => {
  cleanup();
  if (currentTransport) await currentTransport.close();
  await Promise.allSettled(settled);
  currentTransport = undefined;
  process.off("unhandledRejection", unhandled);
  window.removeEventListener("unhandledrejection", unhandled);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  expect(
    diagnostics,
    "No act warnings, React errors, or other console warnings"
  ).toEqual([]);
  expect(metrics.outstanding).toBe(0);
  expect(metrics.unhandledRejections).toBe(0);
});
function controls(container: HTMLElement) {
  const q = within(container);
  const field = (name = "Application name") =>
    q.getByLabelText(new RegExp(`^${name}`)) as HTMLInputElement;
  const save = () =>
    q.getByRole("button", { name: "Save settings" }) as HTMLButtonElement;
  const reset = () =>
    q.getByRole("button", { name: "Reset changes" }) as HTMLButtonElement;
  const edit = (value: string, name?: string) => {
    metrics.events++;
    fireEvent.change(field(name), { target: { value } });
  };
  const submit = (n = 1) => {
    act(() => {
      for (let i = 0; i < n; i++) {
        metrics.events++;
        metrics.submitEvents++;
        fireEvent.submit(save().closest("form")!);
      }
    });
  };
  const clickReset = () => {
    metrics.events++;
    fireEvent.click(reset());
  };
  const noSuccess = () => expect(q.queryByText(/Settings saved\./)).toBeNull();
  const frozen = () => {
    for (const control of save()
      .closest("form")!
      .querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement
      >("input,textarea"))
      expect(control.disabled).toBe(true);
    expect(save().disabled).toBe(true);
    expect(reset().disabled).toBe(true);
  };
  return { q, field, save, reset, edit, submit, clickReset, noSuccess, frozen };
}
async function mount(random: () => number, data = fixture()) {
  const transport = new Transport(random);
  currentTransport = transport;
  vi.stubGlobal("fetch", transport.fetch);
  let admin!: ReturnType<typeof useAdmin>;
  function Workspace() {
    admin = useAdmin();
    return createElement(
      Fragment,
      null,
      createElement(
        "button",
        {
          onClick: () => {
            collect(admin.connectLive());
          },
        },
        "Connect fixture"
      ),
      createElement(
        "button",
        {
          onClick: () => {
            collect(admin.refresh());
          },
        },
        "Refresh fixture"
      ),
      createElement(
        "button",
        {
          onClick: () => {
            collect(admin.logout());
          },
        },
        "Logout fixture"
      ),
      createElement("button", { onClick: admin.switchDemo }, "Demo fixture"),
      createElement(
        "output",
        { "data-testid": "provider-busy" },
        String(admin.busy)
      ),
      createElement(Operations, {
        page: "settings",
        data: admin.data,
        search: "",
        onAction: (action: AdminAction) => collect(admin.onAction(action)),
      })
    );
  }
  const view = render(createElement(Workspace));
  metrics.events++;
  const ui = controls(view.container);
  const click = (name: string, n = 1) =>
    act(() => {
      for (let i = 0; i < n; i++) {
        metrics.events++;
        if (name === "Refresh fixture") metrics.refreshClickEvents++;
        fireEvent.click(ui.q.getByRole("button", { name }));
      }
    });
  click("Connect fixture");
  await transport.settle(transport.next("/api/admin/session"), {});
  metrics.snapshotEvents++;
  await transport.settle(transport.next("/api/admin/snapshot"), data);
  expect(ui.field().value).toBe(data.settings.appName);
  toast.success.mockClear();
  toast.error.mockClear();
  return { ...view, ...ui, transport, click, admin: () => admin };
}
async function refreshTo(
  w: Awaited<ReturnType<typeof mount>>,
  data: AdminSnapshot
) {
  w.click("Refresh fixture");
  await w.transport.settle(w.transport.next("/api/admin/session"), {});
  metrics.snapshotEvents++;
  await w.transport.settle(w.transport.next("/api/admin/snapshot"), data);
}
async function finish(
  w: Awaited<ReturnType<typeof mount>>,
  data: AdminSnapshot
) {
  await w.transport.settle(w.transport.next("/api/admin/action"), {
    action: "settings.update",
  });
  metrics.snapshotEvents++;
  await w.transport.settle(w.transport.next("/api/admin/snapshot"), data);
}
async function scenario(family: string, run: () => Promise<void>) {
  const at = performance.now();
  metrics.scenariosStarted++;
  try {
    await run();
    metrics.scenariosPassed++;
    metrics.families[family] = (metrics.families[family] ?? 0) + 1;
  } finally {
    cleanup();
    if (currentTransport) await currentTransport.close();
    await Promise.allSettled(settled);
    settled = [];
    currentTransport = undefined;
    metrics.scenarioLatencyMs.push(performance.now() - at);
    expect(metrics.outstanding).toBe(0);
  }
}
const identityChanges = [
  (d: AdminSnapshot) => ({ ...d, actor: { ...d.actor, id: "next-account" } }),
  (d: AdminSnapshot) => ({
    ...d,
    actor: { ...d.actor, openId: "next-principal" },
  }),
  (d: AdminSnapshot) => ({
    ...d,
    actor: { ...d.actor, operatorId: "next-operator" },
  }),
  (d: AdminSnapshot) => ({
    ...d,
    actor: { ...d.actor, role: "analyst" as const },
  }),
  (d: AdminSnapshot) => ({
    ...d,
    connection: { ...d.connection, mode: "demo" as const },
  }),
];

describe("fixed-seed actual frontend load; controlled mock network only", () => {
  it.each(seeds)(
    "provider + Operations stress seed %i",
    async seed => {
      const random = rng(seed);
      for (let round = 0; round < 30; round++) {
        const kind = round % 6;
        await scenario(
          [
            "normalized-save-and-conflict",
            "unknown-no-retry",
            "post-ack-divergence",
            "cancel-late-transport",
            "refresh-generation-burst",
            "confirmation-authority",
          ][kind],
          async () => {
            const data = fixture(`Baseline ${round}`);
            const w = await mount(random, data);
            const burst = 12 + (random() % 25);
            if (kind === 0) {
              // Clean snapshot churn adopts exact values, then local edits remain local.
              let latest = data;
              for (let i = 0, n = 3 + (random() % 4); i < n; i++) {
                latest = {
                  ...data,
                  settings: {
                    ...data.settings,
                    appName: `Remote ${i}`,
                    description: `Churn ${i}`,
                  },
                };
                await refreshTo(w, latest);
                expect(w.field().value).toBe(latest.settings.appName);
                expect(w.save().disabled).toBe(true);
              }
              w.edit("  Desired name  ");
              w.edit(" SUPPORT@EXAMPLE.TEST ", "Support email");
              w.edit("  Desired description  ", "Platform description");
              w.submit(burst);
              w.frozen();
              expect(w.transport.count("/api/admin/action")).toBe(1);
              const request = w.transport.next("/api/admin/action");
              const action = asSettings(
                JSON.parse(String(request.init?.body)) as AdminAction
              );
              expect(action.expectedSettings).toEqual(latest.settings);
              expect(action.value).toEqual({
                ...latest.settings,
                appName: "Desired name",
                supportEmail: "SUPPORT@EXAMPLE.TEST",
                description: "Desired description",
              });
              const sessions = w.transport.count("/api/admin/session");
              w.click("Refresh fixture", burst);
              expect(w.transport.count("/api/admin/session")).toBe(sessions);
              expect(request.init?.signal?.aborted).toBe(false);
              w.edit("Forbidden during save");
              w.clickReset();
              expect(w.field().value).toBe("  Desired name  ");
              w.noSuccess();
              const confirmed = {
                ...latest,
                settings: normalized(action.value),
              };
              await finish(w, confirmed);
              expect(w.field().value).toBe("Desired name");
              expect(w.field("Support email").value).toBe(
                "support@example.test"
              );
              expect(w.q.getByText(/Settings saved\./)).toBeTruthy();
              expect(w.q.queryByText("Unsaved changes")).toBeNull();
              const remote = {
                ...confirmed,
                settings: {
                  ...confirmed.settings,
                  appName: "After acknowledgement",
                },
              };
              await refreshTo(w, remote);
              expect(w.field().value).toBe("After acknowledgement");
              w.noSuccess();
              w.edit("Preserved draft");
              const conflict = {
                ...remote,
                settings: {
                  ...remote.settings,
                  description: "Another operator",
                },
              };
              await refreshTo(w, conflict);
              expect(w.field().value).toBe("Preserved draft");
              expect(
                w.q.getByText(/Settings changed on the server/)
              ).toBeTruthy();
              expect(w.save().disabled).toBe(true);
              w.submit(burst);
              expect(w.transport.count("/api/admin/action")).toBe(1);
              w.clickReset();
              expect(w.field().value).toBe(conflict.settings.appName);
              expect(w.field("Platform description").value).toBe(
                conflict.settings.description
              );
              w.edit("Explicitly reconciled");
              w.submit(burst);
              const second = asSettings(
                JSON.parse(
                  String(w.transport.next("/api/admin/action").init?.body)
                ) as AdminAction
              );
              expect(second.expectedSettings).toEqual(conflict.settings);
              await finish(w, {
                ...conflict,
                settings: normalized(second.value),
              });
              expect(w.transport.count("/api/admin/action")).toBe(2);
            } else if (kind === 1) {
              w.edit("Unknown outcome draft");
              w.submit(burst);
              w.frozen();
              const failure = Math.floor(round / 6) % 5;
              await w.transport.settle(
                w.transport.next("/api/admin/action"),
                { error: "Synthetic failure" },
                [500, 502, 503, 408, 200][failure],
                failure === 4
                  ? Object.assign(new Error("Synthetic timeout"), {
                      name: "TimeoutError",
                    })
                  : undefined
              );
              expect(
                w.q.getByText(/action outcome is unconfirmed/)
              ).toBeTruthy();
              expect(w.field().value).toBe("Unknown outcome draft");
              w.noSuccess();
              expect(w.field().disabled).toBe(false);
              expect(w.transport.count("/api/admin/action")).toBe(1);
              expect(w.transport.count("/api/admin/snapshot")).toBe(1);
              await act(async () => {
                for (let i = 0; i < 12; i++) await Promise.resolve();
              });
              expect(w.transport.count("/api/admin/action")).toBe(1);
            } else if (kind === 2) {
              w.edit("Desired draft");
              w.submit(burst);
              const request = w.transport.next("/api/admin/action");
              const action = asSettings(
                JSON.parse(String(request.init?.body)) as AdminAction
              );
              const keys = Object.keys(
                data.settings
              ) as (keyof PlatformSettings)[];
              const key = keys[(seed + Math.floor(round / 6)) % keys.length];
              const changed = normalized(action.value);
              const old = changed[key];
              Object.assign(changed, {
                [key]:
                  typeof old === "boolean"
                    ? !old
                    : typeof old === "number"
                      ? old + 1
                      : `Remote ${key}@example.test`,
              });
              await finish(w, { ...data, settings: changed });
              expect(w.admin().data.settings).toEqual(changed);
              expect(w.field().value).toBe("Desired draft");
              expect(
                w.q.getByText(/settings changed before confirmation/)
              ).toBeTruthy();
              expect(
                w.q.getByText(/Settings changed on the server/)
              ).toBeTruthy();
              w.noSuccess();
              expect(w.save().disabled).toBe(true);
              w.submit(burst);
              expect(w.transport.count("/api/admin/action")).toBe(1);
              w.clickReset();
              expect(w.field().value).toBe(changed.appName);
              expect(w.q.queryByText("Unsaved changes")).toBeNull();
            } else if (kind === 3) {
              w.edit("Old generation draft");
              w.submit(burst);
              let old = w.transport.next("/api/admin/action");
              const atConfirmation = Math.floor(round / 6) % 2 === 1;
              if (atConfirmation) {
                await w.transport.settle(old, {});
                old = w.transport.next("/api/admin/snapshot");
              }
              w.click(
                Math.floor(round / 6) % 2 ? "Logout fixture" : "Demo fixture"
              );
              expect(old.init?.signal?.aborted).toBe(true);
              w.noSuccess();
              w.click("Connect fixture");
              await w.transport.settle(
                w.transport.next("/api/admin/session"),
                {}
              );
              const next = {
                ...data,
                actor: { ...data.actor, operatorId: "next-operator" },
                settings: {
                  ...data.settings,
                  appName: "Next generation baseline",
                },
              };
              await w.transport.settle(
                w.transport
                  .pending("/api/admin/snapshot")
                  .find(r => r !== old)!,
                next
              );
              w.edit("Next generation draft");
              w.submit(burst);
              w.frozen();
              await w.transport.settle(old, atConfirmation ? data : {});
              expect(w.field().value).toBe("Next generation draft");
              w.frozen();
              w.noSuccess();
              expect(w.q.queryByText(/canceled|unconfirmed/)).toBeNull();
              const latest = asSettings(
                JSON.parse(
                  String(w.transport.next("/api/admin/action").init?.body)
                ) as AdminAction
              );
              await finish(w, { ...next, settings: normalized(latest.value) });
              expect(w.q.getByText(/Settings saved\./)).toBeTruthy();
              expect(w.field().value).toBe("Next generation draft");
            } else if (kind === 4) {
              // Bounded refresh bursts supersede old connections; old session replies still arrive.
              const n = 3 + (random() % 5);
              w.click("Refresh fixture", n);
              const sessions = w.transport.pending("/api/admin/session");
              expect(sessions).toHaveLength(n);
              w.edit("Draft while reconnecting");
              const direct = asSettings({
                type: "settings.update",
                expectedSettings: data.settings,
                value: { ...data.settings, appName: "Blocked" },
                note: "Synthetic",
              });
              act(() => {
                collect(w.admin().onAction(direct));
              });
              expect(w.transport.count("/api/admin/action")).toBe(0);
              for (let i = 0; i < sessions.length - 1; i++) {
                expect(sessions[i].init?.signal?.aborted).toBe(true);
                await w.transport.settle(sessions[i], {});
                await w.transport.settle(
                  w.transport.next("/api/admin/snapshot"),
                  {
                    ...data,
                    settings: { ...data.settings, appName: "Stale refresh" },
                  }
                );
                expect(w.q.getByTestId("provider-busy").textContent).toBe(
                  "true"
                );
                expect(w.admin().data.settings.appName).toBe(
                  data.settings.appName
                );
              }
              await w.transport.settle(sessions[sessions.length - 1], {});
              await w.transport.settle(
                w.transport.next("/api/admin/snapshot"),
                {
                  ...data,
                  settings: { ...data.settings, appName: "Newest refresh" },
                }
              );
              expect(w.q.getByTestId("provider-busy").textContent).toBe(
                "false"
              );
              expect(w.field().value).toBe("Draft while reconnecting");
              expect(
                w.q.getByText(/Settings changed on the server/)
              ).toBeTruthy();
              w.submit(burst);
              expect(w.transport.count("/api/admin/action")).toBe(0);
              w.clickReset();
              expect(w.field().value).toBe("Newest refresh");
            } else {
              w.edit("Old authority draft");
              w.submit(burst);
              const change = identityChanges[Math.floor(round / 6) % 4];
              const next = change({
                ...data,
                settings: {
                  ...data.settings,
                  appName: "Changed authority baseline",
                },
              });
              await finish(w, next);
              expect(w.field().value).toBe(next.settings.appName);
              w.noSuccess();
              expect(w.q.queryByText("Unsaved changes")).toBeNull();
              expect(toast.success).not.toHaveBeenCalledWith(
                "Administrator action recorded"
              );
              if (next.actor.role === "analyst") {
                expect(w.field().readOnly).toBe(true);
                w.edit("Unauthorized");
                w.submit(burst);
                expect(w.transport.count("/api/admin/action")).toBe(1);
              }
            }
          }
        );
        if ((round + 1) % 6 === 0)
          console.log(
            `[frontend] seed=${seed} provider schedules=${round + 1}/30 total=${metrics.scenariosPassed} events=${metrics.events} peakMock=${metrics.peakOutstanding}`
          );
      }
    },
    120_000
  );

  it.each(seeds)(
    "DOM snapshot and stale completion schedules seed %i",
    async seed => {
      const random = rng(seed ^ 0xabcdef);
      for (let round = 0; round < 25; round++)
        await scenario("DOM-generation-and-churn", async () => {
          vi.stubGlobal(
            "fetch",
            vi.fn(() => {
              throw new Error(
                "Unexpected network from Operations-only schedule"
              );
            })
          );
          const data = fixture();
          const deferreds: {
            resolve: (v: AdminSnapshot) => void;
            reject: (e: Error) => void;
            promise: Promise<AdminSnapshot>;
          }[] = [];
          const onAction = vi.fn((_action: AdminAction) => {
            let resolve!: (v: AdminSnapshot) => void;
            let reject!: (e: Error) => void;
            const promise = new Promise<AdminSnapshot>((yes, no) => {
              resolve = yes;
              reject = no;
            });
            deferreds.push({ resolve, reject, promise });
            return collect(promise);
          });
          const element = (d: AdminSnapshot) =>
            createElement(Operations, {
              page: "settings",
              data: d,
              search: "",
              onAction,
            });
          const view = render(element(data));
          const w = controls(view.container);
          metrics.events++;
          const replace = (d: AdminSnapshot) => {
            metrics.events++;
            metrics.snapshotEvents++;
            view.rerender(element(d));
          };
          try {
            // Hundreds of actual controlled event schedules, not a state-model substitute.
            let latest = data;
            for (let i = 0, n = 12 + (random() % 15); i < n; i++) {
              latest = {
                ...data,
                settings: {
                  ...data.settings,
                  appName: `Churn ${i}`,
                  description: `Snapshot ${i}`,
                },
              };
              replace(latest);
              expect(w.field().value).toBe(latest.settings.appName);
              expect(w.save().disabled).toBe(true);
            }
            w.edit("Old workspace draft");
            w.submit(15 + (random() % 20));
            expect(onAction).toHaveBeenCalledTimes(1);
            w.frozen();
            const next = identityChanges[round % identityChanges.length]({
              ...data,
              settings: { ...data.settings, appName: "New workspace baseline" },
            });
            replace(next);
            expect(w.field().value).toBe("New workspace baseline");
            w.noSuccess();
            if (next.actor.role === "analyst") {
              w.edit("Unauthorized draft");
              w.submit(20);
              expect(onAction).toHaveBeenCalledTimes(1);
              await act(async () =>
                deferreds[0].reject(new Error("Old authority error"))
              );
              expect(w.field().value).toBe("New workspace baseline");
              expect(w.q.queryByText("Old authority error")).toBeNull();
            } else {
              w.edit("Current workspace draft");
              w.submit(15 + (random() % 20));
              expect(onAction).toHaveBeenCalledTimes(2);
              const phase = Math.floor(round / 5) % 3;
              if (phase === 0) {
                await act(async () =>
                  deferreds[0].resolve({
                    ...data,
                    settings: { ...data.settings, appName: "Late old success" },
                  })
                );
                w.frozen();
                expect(w.field().value).toBe("Current workspace draft");
                w.noSuccess();
                await act(async () =>
                  deferreds[1].reject(new Error("Current workspace error"))
                );
                expect(w.q.getByText("Current workspace error")).toBeTruthy();
                expect(w.field().disabled).toBe(false);
              } else if (phase === 1) {
                await act(async () =>
                  deferreds[1].reject(new Error("Current workspace error"))
                );
                await act(async () =>
                  deferreds[0].reject(new Error("Late old error"))
                );
                expect(w.q.getByText("Current workspace error")).toBeTruthy();
                expect(w.q.queryByText("Late old error")).toBeNull();
                w.noSuccess();
              } else {
                await act(async () =>
                  deferreds[1].resolve({
                    ...next,
                    settings: {
                      ...next.settings,
                      appName: "Current workspace draft",
                    },
                  })
                );
                await act(async () =>
                  deferreds[0].resolve({
                    ...data,
                    settings: { ...data.settings, appName: "Late old success" },
                  })
                );
                expect(w.q.getByText(/Settings saved\./)).toBeTruthy();
                expect(w.q.queryByText("Unsaved changes")).toBeNull();
              }
              expect(w.field().value).toBe("Current workspace draft");
              expect(w.q.queryByText("Late old error")).toBeNull();
            }
            expect(fetch).not.toHaveBeenCalled();
          } finally {
            cleanup();
            await act(async () => {
              for (const pending of deferreds)
                pending.reject(new Error("Owned fixture cleanup"));
              await Promise.allSettled(deferreds.map(d => d.promise));
            });
          }
        });
      console.log(
        `[frontend] seed=${seed} DOM schedules=25/25 total=${metrics.scenariosPassed} events=${metrics.events} peakMock=${metrics.peakOutstanding}`
      );
    },
    120_000
  );
});
function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const quantile = (p: number) =>
    sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? 0;
  return {
    count: values.length,
    min: sorted[0] ?? 0,
    mean: values.reduce((a, b) => a + b, 0) / (values.length || 1),
    p50: quantile(0.5),
    p95: quantile(0.95),
    p99: quantile(0.99),
    max: sorted.at(-1) ?? 0,
  };
}
afterAll(() => {
  mkdirSync(output, { recursive: true });
  const { requestLatencyMs, scenarioLatencyMs, ...counts } = metrics;
  const result = {
    ...counts,
    elapsedMs: performance.now() - started,
    requestLatencyMs: stats(requestLatencyMs),
    scenarioLatencyMs: stats(scenarioLatencyMs),
    completedAt: new Date().toISOString(),
  };
  writeFileSync(
    `${output}/results.json`,
    JSON.stringify(result, null, 2) + "\n"
  );
  writeFileSync(
    `${output}/report.md`,
    `# Frontend settings load verification\n\nActual React Operations renders exercise the applied useAdmin and useSettingsDraft. Transport, responses, session/auth, provider and service outcomes are simulated; no browser, real HTTP, PostgreSQL, Supabase or production systems are exercised.\n\n## Computed run evidence\n\n- Fixed seeds: ${seeds.join(", ")}\n- Scenarios passed/started: ${metrics.scenariosPassed}/${metrics.scenariosStarted}\n- Controlled events: ${metrics.events}; submits: ${metrics.submitEvents}; refresh clicks: ${metrics.refreshClickEvents}; snapshot events: ${metrics.snapshotEvents}.\n- Mock requests: ${metrics.mockRequests}; fulfilled: ${metrics.mockFulfilled}; rejected: ${metrics.mockRejected}; outstanding at end: ${metrics.outstanding}; peak outstanding: ${metrics.peakOutstanding} (bound ${metrics.mockOutstandingBound}).\n- Immediately all-settled user operations: ${metrics.allSettledOperations}; fulfilled: ${metrics.fulfilledOperations}; rejected: ${metrics.rejectedOperations}.\n- Console errors/warnings: ${metrics.consoleErrors}/${metrics.consoleWarnings}; observed unhandled rejections: ${metrics.unhandledRejections}.\n- Mock request wall-time latency: ${JSON.stringify(stats(requestLatencyMs))} ms. Includes deliberately gated waits and jsdom/assertion work, not network latency.\n- Scenario wall-time latency: ${JSON.stringify(stats(scenarioLatencyMs))} ms.\n\n## Assertions\n\nDuplicate DOM submits admit one save per workspace; refresh/write exclusion; frozen inputs/toggles/reset; exact nine-field adopted baseline; trimmed payload and lowercased confirmation email; clean refresh adoption; dirty preservation and explicit conflict reset; post-ack mismatches; 5xx/408/synthetic TimeoutError unknown outcomes without automatic retries; principal/account/operator/role/mode invalidation; logout/mode cancellation and late mock transports ignoring abort; stale results cannot clear newer busy/draft/error/success. Bounded refresh generations and DOM churn are exercised with seeded microtask jitter and immediate all-settled promise accounting.\n\n## Boundaries\n\nOne workspace at a time; bounded mock request concurrency. This is event-schedule stress, not production capacity or real network/provider/database load. Timeout is a synthetic transport rejection, not a timed real socket. No production records, DSNs, cookies or tokens are emitted. No source, dependency, package/lockfile, CI, Git staging/commit/push or deployment changes are performed.\n`
  );
  console.log(
    `[frontend] completed scenarios=${metrics.scenariosPassed}/${metrics.scenariosStarted} events=${metrics.events} mockRequests=${metrics.mockRequests} peak=${metrics.peakOutstanding} requestP95Ms=${stats(requestLatencyMs).p95.toFixed(2)}`
  );
});
