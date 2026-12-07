// Author: Grok
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { get } from "node:http";
import { createConnection, type Socket } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

type Message = { event: string; port?: number; queries?: number };
type Exit = { code: number | null; signal: NodeJS.Signals | null };
const root = fileURLToPath(new URL("../../", import.meta.url));
const script = path.join(root, "scripts/shutdown-acceptance-fixture.ts");

async function within<T>(
  pending: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Fixture ${label} timed out`)),
          ms
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function launchFixture(args: string[] = []) {
  // Direct Node process: no shell/package-manager descendants or inherited app,
  // provider, signing, database, HOME, dotenv or NODE_OPTIONS credentials.
  const child = spawn(process.execPath, ["--import", "tsx", script, ...args], {
    cwd: root,
    env: {
      NODE_ENV: "test",
      PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
    },
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  const messages: Message[] = [];
  const events = new EventEmitter();
  const sockets = new Set<Socket>();
  let closed = false;
  let stdout = "";
  let stderr = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    stdout += chunk;
    if (stdout.length > 32_768) child.kill("SIGKILL");
  });
  child.stderr?.on("data", (chunk: string) => {
    stderr += chunk;
    if (stderr.length > 16_384) child.kill("SIGKILL");
  });
  child.on("message", message => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("event" in message) ||
      typeof message.event !== "string"
    )
      return;
    messages.push(message as Message);
    events.emit("message");
  });
  // A spawn failure is reported by the bounded startup wait, not an unhandled
  // error event. No raw OS/driver error is included in evidence.
  child.on("error", () => undefined);
  const exited = new Promise<Exit>(resolve => {
    child.once("close", (code, signal) => {
      closed = true;
      resolve({ code, signal });
    });
  });

  async function waitEvent(name: string, count = 1, ms = 8_000) {
    const find = () =>
      messages.filter(message => message.event === name)[count - 1];
    const existing = find();
    if (existing) return existing;
    let listener!: () => void;
    const pending = new Promise<Message>(resolve => {
      listener = () => {
        const message = find();
        if (message) resolve(message);
      };
      events.on("message", listener);
    });
    try {
      return await within(
        Promise.race([
          pending,
          exited.then(result => {
            throw new Error(`Fixture exited before ${name} (${result.code})`);
          }),
        ]),
        ms,
        name
      );
    } finally {
      events.off("message", listener);
    }
  }

  return {
    child,
    messages,
    sockets,
    exited,
    waitEvent,
    async start() {
      const { port } = await waitEvent("started");
      if (!Number.isInteger(port) || !port || port < 1 || port > 65_535)
        throw new Error("Fixture did not own a valid loopback port");
      return port;
    },
    assertSafeOutput() {
      expect(stderr).toBe("");
      const lines = stdout.trim().split("\n");
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line).toMatch(
          /^CIRCLES-SHUTDOWN-FIXTURE \{"event":"[a-z-]+"(?:,"(?:port|queries)":\d+)?\}$/
        );
        const record = JSON.parse(
          line.slice("CIRCLES-SHUTDOWN-FIXTURE ".length)
        ) as Message;
        expect([
          "started",
          "held",
          "draining",
          "ready-request",
          "released",
          "pool-closed",
          "startup-rejected",
        ]).toContain(record.event);
      }
    },
    async dispose() {
      for (const socket of sockets) socket.destroy();
      if (!closed) child.kill("SIGKILL");
      await within(exited, 2_000, "owned child cleanup");
    },
  };
}

type Fixture = ReturnType<typeof launchFixture>;

async function httpRead(port: number, route: string) {
  return within(
    new Promise<{ status: number; cache: string | undefined; body: string }>(
      (resolve, reject) => {
        const request = get(
          { host: "127.0.0.1", port, path: route, agent: false },
          response => {
            let body = "";
            response.setEncoding("utf8");
            response.on("data", (chunk: string) => {
              body += chunk;
            });
            response.on("end", () =>
              resolve({
                status: response.statusCode ?? 0,
                cache: response.headers["cache-control"],
                body,
              })
            );
            response.on("error", () =>
              reject(new Error("Fixture HTTP response failed"))
            );
          }
        );
        request.setTimeout(2_000, () => request.destroy());
        request.on("error", () =>
          reject(new Error("Fixture HTTP request failed"))
        );
      }
    ),
    3_000,
    "HTTP read"
  );
}

async function heldRequest(fixture: Fixture, port: number) {
  const socket = createConnection({ host: "127.0.0.1", port });
  fixture.sockets.add(socket);
  let text = "";
  let closed = false;
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    text += chunk;
    if (text.length > 32_768) socket.destroy();
  });
  socket.on("error", () => undefined); // ECONNRESET is valid forced termination.
  const ended = new Promise<void>(resolve =>
    socket.once("close", () => {
      closed = true;
      resolve();
    })
  );
  await within(
    new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", () =>
        reject(new Error("Fixture held connection failed"))
      );
    }),
    2_000,
    "held connection startup"
  );
  socket.write(
    "GET /fixture/hold HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: keep-alive\r\n\r\n"
  );
  await fixture.waitEvent("held");
  return { socket, ended, text: () => text, closed: () => closed };
}

async function expectListenerClosed(fixture: Fixture, port: number) {
  const socket = createConnection({ host: "127.0.0.1", port });
  fixture.sockets.add(socket);
  try {
    const code = await within(
      new Promise<string | undefined>((resolve, reject) => {
        socket.once("connect", () =>
          reject(new Error("Fixture listener still accepted connections"))
        );
        socket.once("error", (error: NodeJS.ErrnoException) =>
          resolve(error.code)
        );
      }),
      2_000,
      "listener closure"
    );
    expect(code).toBe("ECONNREFUSED");
  } finally {
    socket.destroy();
  }
}

// Kept out of default unit execution without central-config edits. Parent owns
// CI/package wiring: explicitly opt in with CIRCLES_SHUTDOWN_ACCEPTANCE=1.
describe.skipIf(process.env.CIRCLES_SHUTDOWN_ACCEPTANCE !== "1")(
  "local child-process shutdown acceptance",
  () => {
    it("drains real held HTTP, fails cached readiness closed, and then closes the pool", async () => {
      const fixture = launchFixture();
      try {
        const port = await fixture.start();
        expect((await httpRead(port, "/api/health")).status).toBe(200);
        const ready = await httpRead(port, "/api/ready");
        expect(ready).toEqual({
          status: 200,
          cache: "no-store",
          body: '{"ready":true}',
        });
        const held = await heldRequest(fixture, port);
        expect(fixture.child.kill("SIGTERM")).toBe(true);
        await fixture.waitEvent("draining");
        expect(held.closed()).toBe(false);
        await expectListenerClosed(fixture, port);
        // Use the already active socket: server.close correctly refuses *new*
        // connections, while this real pipelined request exercises /api/ready.
        held.socket.write(
          "GET /api/ready HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
        );
        await fixture.waitEvent("ready-request", 2);
        expect(
          fixture.messages.some(message => message.event === "pool-closed")
        ).toBe(false);
        fixture.child.send({ action: "release" });
        await within(held.ended, 3_000, "released HTTP completion");
        expect(held.text()).toContain("HTTP/1.1 200 OK");
        expect(held.text()).toContain("released");
        expect(held.text()).toMatch(
          /HTTP\/1\.1 503 Service Unavailable[\s\S]*Cache-Control: no-store[\s\S]*\{"ready":false\}/i
        );
        expect(await within(fixture.exited, 3_000, "graceful exit")).toEqual({
          code: 0,
          signal: null,
        });
        expect(
          fixture.messages.filter(message => message.event === "pool-closed")
        ).toEqual([{ event: "pool-closed", queries: 1 }]);
        expect(
          fixture.messages.findIndex(message => message.event === "released")
        ).toBeLessThan(
          fixture.messages.findIndex(message => message.event === "pool-closed")
        );
        fixture.assertSafeOutput();
      } finally {
        await fixture.dispose();
      }
    }, 20_000);

    it("terminates an unreleased real HTTP request at the default ten-second deadline", async () => {
      const fixture = launchFixture();
      try {
        const port = await fixture.start();
        const held = await heldRequest(fixture, port);
        const started = performance.now();
        expect(fixture.child.kill("SIGTERM")).toBe(true);
        await fixture.waitEvent("draining");
        expect(held.closed()).toBe(false);
        expect(
          await within(fixture.exited, 15_000, "production deadline exit")
        ).toEqual({ code: 1, signal: null });
        const elapsed = performance.now() - started;
        expect(elapsed).toBeGreaterThanOrEqual(9_500);
        expect(elapsed).toBeLessThan(15_000);
        await within(held.ended, 2_000, "forced HTTP closure");
        expect(held.text()).not.toContain("released");
        expect(
          fixture.messages.some(message => message.event === "pool-closed")
        ).toBe(false);
        fixture.assertSafeOutput();
      } finally {
        await fixture.dispose();
      }
    }, 30_000);

    it("forces a held-request child to exit on a second, different OS signal", async () => {
      const fixture = launchFixture();
      try {
        const port = await fixture.start();
        const held = await heldRequest(fixture, port);
        expect(fixture.child.kill("SIGINT")).toBe(true);
        await fixture.waitEvent("draining");
        expect(held.closed()).toBe(false);
        expect(fixture.child.kill("SIGTERM")).toBe(true);
        expect(
          await within(fixture.exited, 3_000, "second-signal exit")
        ).toEqual({ code: 1, signal: null });
        await within(held.ended, 2_000, "second-signal HTTP closure");
        expect(
          fixture.messages.filter(message => message.event === "draining")
        ).toHaveLength(1);
        expect(
          fixture.messages.some(message => message.event === "pool-closed")
        ).toBe(false);
        fixture.assertSafeOutput();
      } finally {
        await fixture.dispose();
      }
    }, 15_000);

    it("bounds rejected startup and cleanup without opening a listener", async () => {
      const fixture = launchFixture(["--unexpected"]);
      try {
        await expect(fixture.start()).rejects.toThrow(
          "Fixture exited before started (64)"
        );
        expect(
          await within(fixture.exited, 2_000, "rejected startup exit")
        ).toEqual({ code: 64, signal: null });
        expect(fixture.messages).toEqual([{ event: "startup-rejected" }]);
        fixture.assertSafeOutput();
      } finally {
        await fixture.dispose();
      }
    }, 15_000);
  }
);
