// @vitest-environment jsdom
import { createElement, StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AdminAction, AdminSnapshot } from "../../shared/admin";
import Operations from "../../client/src/pages/admin/Operations";

type ActionHandler = (action: AdminAction) => Promise<AdminSnapshot | void>;

function snapshot(mode: "live" | "demo" = "live"): AdminSnapshot {
  return {
    actor: {
      id: "synthetic-mobile-id",
      openId: "synthetic-principal",
      operatorId: "synthetic-operator",
      name: "Synthetic Owner",
      role: "owner",
    },
    settings: {
      appName: "Synthetic Circles",
      supportEmail: "support@example.test",
      description: "Synthetic baseline",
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
    connection: { mode, ready: true, writesReady: true, message: "Synthetic" },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function workspace(data: AdminSnapshot, onAction: ActionHandler) {
  const element = (next: AdminSnapshot) =>
    createElement(Operations, {
      page: "settings",
      data: next,
      search: "",
      onAction,
    });
  const view = render(element(data));
  return {
    ...view,
    replace: (next: AdminSnapshot) => view.rerender(element(next)),
  };
}

function field(name = "Application name") {
  return screen.getByLabelText(new RegExp(`^${name}`)) as HTMLInputElement;
}
function save() {
  return screen.getByRole("button", {
    name: "Save settings",
  }) as HTMLButtonElement;
}
function reset() {
  return screen.getByRole("button", {
    name: "Reset changes",
  }) as HTMLButtonElement;
}
function edit(value = "Local draft") {
  fireEvent.change(field(), { target: { value } });
}
function submit() {
  fireEvent.submit(save().closest("form")!);
}
function settingsAction(action: AdminAction) {
  if (action.type !== "settings.update")
    throw new Error("Expected settings update");
  return action;
}
function expectNoSuccess() {
  expect(screen.queryByText(/Settings saved\./)).toBeNull();
}

beforeEach(() => {
  // These are DOM-only synthetic fixtures; any accidental network request is forbidden.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected network request");
    })
  );
});
afterEach(() => {
  cleanup();
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("Operations settings adopted-baseline lifecycle", () => {
  it("adopts an untouched same-account fresh snapshot without inventing local edits", () => {
    const data = snapshot();
    const onAction = vi.fn(async (_action: AdminAction) => {});
    const view = workspace(data, onAction);
    const latest = {
      ...data,
      settings: {
        ...data.settings,
        appName: "Remote name",
        maintenanceMode: true,
      },
    };
    view.replace(latest);
    expect(field().value).toBe("Remote name");
    expect(
      (
        screen.getByRole("checkbox", {
          name: /Maintenance mode/,
        }) as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(screen.queryByText(/Settings changed on the server/)).toBeNull();
    expect(save().disabled).toBe(true);
    expect(reset().disabled).toBe(true);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("preserves real edits on a remote conflict, refuses even synthetic submit, and explicitly adopts on Reset", async () => {
    const data = snapshot();
    const onAction = vi.fn(async (_action: AdminAction) => {});
    const view = workspace(data, onAction);
    edit();
    const latest = {
      ...data,
      settings: { ...data.settings, appName: "Remote name", maxUploadMb: 12 },
    };
    view.replace(latest);
    expect(field().value).toBe("Local draft");
    expect(screen.getByText(/Settings changed on the server/)).toBeTruthy();
    expect(save().disabled).toBe(true);
    submit();
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(reset());
    expect(field().value).toBe("Remote name");
    expect(field("Maximum upload size").value).toBe("12");
    expect(screen.queryByText(/Settings changed on the server/)).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    edit("New edit after reset");
    await act(async () => submit());
    expect(settingsAction(onAction.mock.calls[0][0]).expectedSettings).toEqual(
      latest.settings
    );
  });

  it("detects edits against the adopted baseline, not object order, and adopts latest when the final edit is reverted", () => {
    const data = snapshot();
    const view = workspace(
      data,
      vi.fn(async (_action: AdminAction) => {})
    );
    view.replace({
      ...data,
      settings: { ...data.settings, appName: data.settings.appName },
    });
    expect(save().disabled).toBe(true);
    edit();
    view.replace({
      ...data,
      settings: { ...data.settings, description: "Remote description" },
    });
    expect(screen.getByText(/Settings changed on the server/)).toBeTruthy();
    edit(data.settings.appName);
    expect(
      (screen.getByLabelText("Platform description") as HTMLTextAreaElement)
        .value
    ).toBe("Remote description");
    expect(screen.queryByText(/Settings changed on the server/)).toBeNull();
    expect(save().disabled).toBe(true);
  });

  it("sends the exact adopted precondition while trimming editable values and retaining locked live controls", async () => {
    const data = snapshot();
    const pending = deferred<AdminSnapshot | void>();
    const onAction = vi.fn((_action: AdminAction) => pending.promise);
    workspace(data, onAction);
    edit("  Submitted name  ");
    fireEvent.change(field("Support email"), {
      target: { value: "  changed@example.test  " },
    });
    fireEvent.change(screen.getByLabelText("Platform description"), {
      target: { value: "  Submitted description  " },
    });
    expect(field("Maximum upload size").disabled).toBe(true);
    expect(field("Report threshold").disabled).toBe(true);
    for (const checkbox of screen.getAllByRole("checkbox")) {
      expect((checkbox as HTMLInputElement).disabled).toBe(true);
    }
    submit();
    const action = settingsAction(onAction.mock.calls[0][0]);
    expect(action.expectedSettings).toEqual(data.settings);
    expect(action.expectedSettings).not.toBe(data.settings);
    expect(action.value).toEqual({
      ...data.settings,
      appName: "Submitted name",
      supportEmail: "changed@example.test",
      description: "Submitted description",
    });
    await act(async () => pending.resolve({ ...data, settings: action.value }));
  });

  it("freezes every setting, toggle, reset and save through local completion and synchronously rejects duplicate submissions", async () => {
    const user = userEvent.setup();
    const data = snapshot("demo");
    const pending = deferred<AdminSnapshot | void>();
    const onAction = vi.fn((_action: AdminAction) => pending.promise);
    workspace(data, onAction);
    expect(field("Maximum upload size").disabled).toBe(false);
    expect(
      (screen.getAllByRole("checkbox")[0] as HTMLInputElement).disabled
    ).toBe(false);
    edit();
    const form = save().closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(onAction).toHaveBeenCalledTimes(1);
    for (const control of form.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >("input, textarea")) {
      expect(control.disabled).toBe(true);
    }
    expect(save().disabled).toBe(true);
    expect(reset().disabled).toBe(true);
    await user.type(field(), " must not append");
    await user.click(reset());
    expect(field().value).toBe("Local draft");
    expectNoSuccess();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    await act(async () =>
      pending.resolve({
        ...data,
        settings: settingsAction(onAction.mock.calls[0][0]).value,
      })
    );
    expect(field().disabled).toBe(false);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(screen.getByText(/Settings saved\./)).toBeTruthy();
  });

  it("does not clear the draft or claim success when the parent rejects cancellation", async () => {
    const data = snapshot();
    const pending = deferred<AdminSnapshot | void>();
    workspace(
      data,
      vi.fn((_action: AdminAction) => pending.promise)
    );
    edit();
    submit();
    await act(async () =>
      pending.reject(new Error("The operation was canceled."))
    );
    expect(field().value).toBe("Local draft");
    expect(field().disabled).toBe(false);
    expect(save().disabled).toBe(false);
    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(screen.getByText("The operation was canceled.")).toBeTruthy();
    expectNoSuccess();
  });

  it("waits for confirmed completion and adopts normalized server DTO rather than the submitted guess", async () => {
    const data = snapshot();
    const pending = deferred<AdminSnapshot | void>();
    const onAction = vi.fn((_action: AdminAction) => pending.promise);
    const view = workspace(data, onAction);
    edit("Requested Name");
    submit();
    const confirmed = {
      ...data,
      settings: {
        ...data.settings,
        appName: "Normalized server name",
        description: "Server normalization",
      },
    };
    view.replace(confirmed);
    expect(field().value).toBe("Requested Name");
    expect(field().disabled).toBe(true);
    expectNoSuccess();
    await act(async () => pending.resolve(confirmed));
    expect(field().value).toBe("Normalized server name");
    expect(
      (screen.getByLabelText("Platform description") as HTMLTextAreaElement)
        .value
    ).toBe("Server normalization");
    expect(save().disabled).toBe(true);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(screen.queryByText(/Settings changed on the server/)).toBeNull();
    expect(screen.getByText(/Settings saved\./)).toBeTruthy();
    edit("Next edit");
    await act(async () => submit());
    expect(settingsAction(onAction.mock.calls[1][0]).expectedSettings).toEqual(
      confirmed.settings
    );
  });

  it("does not revert a returned confirmed DTO to unchanged stale props", async () => {
    const data = snapshot();
    const onAction = vi.fn(async (_action: AdminAction) => ({
      ...data,
      settings: { ...data.settings, appName: "Returned normalized name" },
    }));
    const view = workspace(data, onAction);
    edit();
    await act(async () => submit());
    view.replace({ ...data });
    expect(field().value).toBe("Returned normalized name");
    expect(screen.getByText(/Settings saved\./)).toBeTruthy();
  });

  it("retains confirmed success when the parent publishes and returns its normalized DTO in the same completion", async () => {
    function ParentHarness() {
      const [data, setData] = useState(snapshot);
      async function onAction(_action: AdminAction) {
        const confirmed = {
          ...data,
          settings: { ...data.settings, appName: "Published normalized DTO" },
        };
        setData(confirmed);
        return confirmed;
      }
      return createElement(Operations, {
        page: "settings",
        data,
        search: "",
        onAction,
      });
    }
    render(createElement(ParentHarness));
    edit();
    await act(async () => submit());
    expect(field().value).toBe("Published normalized DTO");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(screen.getByText(/Settings saved\./)).toBeTruthy();
  });

  it("adopts a later fresh snapshot even when the server has reverted to the pre-save values", async () => {
    const data = snapshot();
    const view = workspace(
      data,
      vi.fn(async (_action: AdminAction) => ({
        ...data,
        settings: { ...data.settings, appName: "Confirmed name" },
      }))
    );
    edit();
    await act(async () => submit());
    expect(field().value).toBe("Confirmed name");
    view.replace({ ...data, settings: { ...data.settings } });
    expect(field().value).toBe(data.settings.appName);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expectNoSuccess();
  });

  it("does not claim divergent concurrent remote changes were saved after a confirmed completion", async () => {
    const data = snapshot();
    const pending = deferred<AdminSnapshot | void>();
    const onAction = vi.fn((_action: AdminAction) => pending.promise);
    const view = workspace(data, onAction);
    edit();
    submit();
    view.replace({
      ...data,
      settings: { ...data.settings, appName: "Concurrent remote change" },
    });
    await act(async () =>
      pending.resolve({
        ...data,
        settings: settingsAction(onAction.mock.calls[0][0]).value,
      })
    );
    expect(field().value).toBe("Local draft");
    expect(screen.getByText(/Settings changed on the server/)).toBeTruthy();
    expect(save().disabled).toBe(true);
    expectNoSuccess();
    fireEvent.click(reset());
    expect(field().value).toBe("Concurrent remote change");
  });

  it("keeps legacy async void demo callers compatible without requiring a live response", async () => {
    workspace(
      snapshot("demo"),
      vi.fn(async (_action: AdminAction) => {})
    );
    edit("  Demo saved name  ");
    await act(async () => submit());
    expect(field().value).toBe("Demo saved name");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(screen.getByText(/Settings saved\./)).toBeTruthy();
  });
});

const identityChanges: Array<[string, (data: AdminSnapshot) => AdminSnapshot]> =
  [
    [
      "mobile account",
      data => ({ ...data, actor: { ...data.actor, id: "next-mobile-id" } }),
    ],
    [
      "principal sharing the mobile ID",
      data => ({ ...data, actor: { ...data.actor, openId: "next-principal" } }),
    ],
    [
      "operator sharing the mobile ID",
      data => ({
        ...data,
        actor: { ...data.actor, operatorId: "next-operator" },
      }),
    ],
    [
      "role downgrade",
      data => ({ ...data, actor: { ...data.actor, role: "analyst" } }),
    ],
    [
      "mode",
      data => ({ ...data, connection: { ...data.connection, mode: "demo" } }),
    ],
  ];

describe("Operations identity and mounted generation guards", () => {
  it.each(identityChanges)(
    "discards drafts and ignores late completion after changing %s",
    async (_name, change) => {
      const data = snapshot();
      const pending = deferred<AdminSnapshot | void>();
      const view = workspace(
        data,
        vi.fn((_action: AdminAction) => pending.promise)
      );
      edit("Old identity draft");
      submit();
      const next = change({
        ...data,
        settings: { ...data.settings, appName: "Next workspace" },
      });
      view.replace(next);
      expect(field().value).toBe("Next workspace");
      expect(screen.queryByText("Unsaved changes")).toBeNull();
      await act(async () =>
        pending.resolve({
          ...data,
          settings: { ...data.settings, appName: "Old late completion" },
        })
      );
      expect(field().value).toBe("Next workspace");
      expect(screen.queryByRole("alert")).toBeNull();
      expectNoSuccess();
      if (next.actor.role === "analyst") {
        expect(field().readOnly).toBe(true);
        expect(save().disabled).toBe(true);
      }
    }
  );

  it.each(["resolve", "reject"] as const)(
    "old %s cannot clear new workspace busy state or contaminate its draft/error",
    async outcome => {
      const data = snapshot();
      const oldPending = deferred<AdminSnapshot | void>();
      const newPending = deferred<AdminSnapshot | void>();
      let submissions = 0;
      const onAction = vi.fn((_action: AdminAction) =>
        ++submissions === 1 ? oldPending.promise : newPending.promise
      );
      const view = workspace(data, onAction);
      edit("Old draft");
      submit();
      const next = {
        ...data,
        actor: { ...data.actor, operatorId: "next-operator" },
        settings: { ...data.settings, appName: "New baseline" },
      };
      view.replace(next);
      edit("New identity draft");
      submit();
      expect(onAction).toHaveBeenCalledTimes(2);
      await act(async () => {
        if (outcome === "resolve")
          oldPending.resolve({
            ...data,
            settings: { ...data.settings, appName: "Old saved" },
          });
        else oldPending.reject(new Error("Old identity failure"));
      });
      expect(field().value).toBe("New identity draft");
      expect(field().disabled).toBe(true);
      expect(save().disabled).toBe(true);
      expect(reset().disabled).toBe(true);
      expect(screen.queryByText("Old identity failure")).toBeNull();
      expectNoSuccess();
      await act(async () =>
        newPending.reject(new Error("Current identity failure"))
      );
      expect(field().disabled).toBe(false);
      expect(screen.getByText("Current identity failure")).toBeTruthy();
      expect(field().value).toBe("New identity draft");
    }
  );

  it.each(["principal", "role"] as const)(
    "rejects a returned DTO with changed %s instead of adopting it",
    async kind => {
      const data = snapshot();
      const pending = deferred<AdminSnapshot | void>();
      workspace(
        data,
        vi.fn((_action: AdminAction) => pending.promise)
      );
      edit();
      submit();
      const actor =
        kind === "role"
          ? { ...data.actor, role: "analyst" as const }
          : { ...data.actor, operatorId: "other-operator" };
      await act(async () =>
        pending.resolve({
          ...data,
          actor,
          settings: { ...data.settings, appName: "Foreign DTO" },
        })
      );
      expect(field().value).toBe("Local draft");
      expect(
        screen.getByText(/operation was canceled because the workspace changed/)
      ).toBeTruthy();
      expect(screen.getByText("Unsaved changes")).toBeTruthy();
      expectNoSuccess();
    }
  );

  it("unmount and remount cannot resurrect an old draft or success", async () => {
    const data = snapshot();
    const pending = deferred<AdminSnapshot | void>();
    const view = workspace(
      data,
      vi.fn((_action: AdminAction) => pending.promise)
    );
    edit("Unmounted draft");
    submit();
    view.unmount();
    workspace(
      data,
      vi.fn(async (_action: AdminAction) => {})
    );
    await act(async () =>
      pending.resolve({
        ...data,
        settings: { ...data.settings, appName: "Unmounted completion" },
      })
    );
    expect(field().value).toBe(data.settings.appName);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expectNoSuccess();
  });

  it("remains mounted and accepts current-generation submission under Strict Mode", async () => {
    const data = snapshot();
    const onAction = vi.fn(async (_action: AdminAction) => ({
      ...data,
      settings: { ...data.settings, appName: "Strict confirmed" },
    }));
    render(
      createElement(
        StrictMode,
        null,
        createElement(Operations, {
          page: "settings",
          data,
          search: "",
          onAction,
        })
      )
    );
    edit();
    await act(async () => submit());
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(field().value).toBe("Strict confirmed");
    expect(screen.getByText(/Settings saved\./)).toBeTruthy();
  });

  it("the generic Operations runner synchronously guards duplicate non-settings actions", async () => {
    const data = snapshot("demo");
    data.users = [
      {
        id: "synthetic-user",
        name: "Synthetic Member",
        handle: "synthetic.member",
        email: "member@example.test",
        avatar: "",
        status: "active",
        verified: false,
        joinedAt: "2026-01-01T00:00:00.000Z",
        lastActiveAt: "2026-01-01T00:00:00.000Z",
        posts: 0,
        circles: 0,
        role: "user",
        bio: "",
      },
    ];
    const pending = deferred<AdminSnapshot | void>();
    const onAction = vi.fn((_action: AdminAction) => pending.promise);
    render(
      createElement(Operations, { page: "users", data, search: "", onAction })
    );
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    const verify = screen.getByRole("button", {
      name: "Verify account",
    }) as HTMLButtonElement;
    act(() => {
      fireEvent.click(verify);
      fireEvent.click(verify);
    });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0].type).toBe("user.verify");
    expect(verify.disabled).toBe(true);
    await act(async () =>
      pending.reject(new Error("Synthetic operation rejected"))
    );
    expect(screen.getByText("Synthetic operation rejected")).toBeTruthy();
  });
});
