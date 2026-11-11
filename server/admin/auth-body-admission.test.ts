import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { connect, type Socket } from "node:net";
import express, { type Request, type Response } from "express";
import { describe, expect, it, vi } from "vitest";
import {
  AUTH_ADMISSION_DEFAULTS,
  createAuthAdmissionGate,
  withAuthAdmissionWork,
} from "../_core/rate-limit";
import {
  AUTH_BODY_READ_DEADLINE_MS,
  REQUEST_BODY_LIMIT_BYTES,
  registerRequestBodyMiddleware,
} from "../_core/request-body";

async function withFixture(
  run: (fixture: {
    origin: string;
    port: number;
    app: express.Express;
    sockets: Set<Socket>;
  }) => Promise<void>
): Promise<void> {
  const app = express();
  const server = createServer(app);
  const sockets = new Set<Socket>();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No listener");
  try {
    await run({
      app,
      sockets,
      port: address.port,
      origin: `http://127.0.0.1:${address.port}`,
    });
  } finally {
    for (const socket of sockets) socket.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}

async function partialPost(
  port: number,
  sockets: Set<Socket>,
  extraHeaders = "Content-Length: 128\r\n",
  prefix = '{"accessToken":"'
): Promise<{ socket: Socket; response: Promise<string> }> {
  const socket = connect(port, "127.0.0.1");
  sockets.add(socket);
  let response = "";
  const ended = new Promise<string>((resolve, reject) => {
    socket.on("data", data => {
      response += data.toString();
    });
    socket.once("end", () => resolve(response));
    socket.once("error", reject);
    socket.setTimeout(3_000, () => {
      socket.destroy();
      reject(new Error("Bounded fixture socket deadline exceeded"));
    });
  });
  // A deliberately aborted client's response need not be awaited.
  void ended.catch(() => undefined);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  socket.write(
    `POST /session HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\n${extraHeaders}\r\n${prefix}`
  );
  return { socket, response: ended };
}

function validPost(origin: string): Promise<globalThis.Response> {
  return fetch(`${origin}/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: '{"accessToken":"synthetic"}',
  });
}

describe("bounded authentication body admission", () => {
  it("defaults to eight leases and a five-second absolute body deadline", () => {
    expect(AUTH_ADMISSION_DEFAULTS.maxConcurrent).toBe(8);
    expect(AUTH_BODY_READ_DEADLINE_MS).toBe(5_000);
    expect(AUTH_ADMISSION_DEFAULTS.bodyReadDeadlineMs).toBe(5_000);
    expect(REQUEST_BODY_LIMIT_BYTES).toBe(1_048_576);
    expect(() => createAuthAdmissionGate({ bodyReadDeadlineMs: 0 })).toThrow(
      "bodyReadDeadlineMs must be a positive integer"
    );
  });

  it("releases all eight real incomplete POST leases at deadline, closes readers, and admits recovery", async () => {
    await withFixture(async ({ app, origin, port, sockets }) => {
      const gate = createAuthAdmissionGate({
        bodyReadDeadlineMs: 600,
        maxRequestsPerPeer: 64,
      });
      let providerCalls = 0;
      let admitted = 0;
      app.use("/session", gate.middleware);
      app.use("/session", (_req, _res, next) => {
        admitted++;
        next();
      });
      registerRequestBodyMiddleware(app);
      app.post("/session", async (_req, res) => {
        await withAuthAdmissionWork(res, () => providerCalls++);
        res.status(204).end();
      });
      const leakedErrors: unknown[] = [];
      app.use(((error, _req, _res, _next) => {
        leakedErrors.push(error);
      }) as express.ErrorRequestHandler);
      const clients = await Promise.all(
        Array.from({ length: 8 }, () => partialPost(port, sockets))
      );
      await vi.waitFor(() => expect(admitted).toBe(8), { timeout: 400 });
      expect(gate.snapshot().active).toBe(8);
      const crowded = await validPost(origin);
      expect(crowded.status).toBe(429);
      expect(await crowded.json()).toEqual({
        error: "Authentication request is temporarily unavailable",
      });
      expect(providerCalls).toBe(0);
      const responses = await Promise.all(
        clients.map(client => client.response)
      );
      for (const response of responses) {
        expect(response).toMatch(/^HTTP\/1\.1 408 /);
        expect(response.toLowerCase()).toContain("connection: close\r\n");
        expect(response.toLowerCase()).toContain("cache-control: no-store\r\n");
        expect(response.split("\r\n\r\n")[1]).toBe(
          '{"error":"Request body read timed out"}'
        );
      }
      expect(gate.snapshot().active).toBe(0);
      expect(providerCalls).toBe(0);
      expect((await validPost(origin)).status).toBe(204);
      expect(providerCalls).toBe(1);
      expect(gate.snapshot().active).toBe(0);
      expect(leakedErrors).toEqual([]);
    });
  });

  it("does not reset the read deadline when chunked clients trickle bytes", async () => {
    await withFixture(async ({ app, port, sockets }) => {
      const gate = createAuthAdmissionGate({ bodyReadDeadlineMs: 180 });
      let providerCalls = 0;
      app.use("/session", gate.middleware);
      registerRequestBodyMiddleware(app);
      app.post("/session", (_req, res) => {
        providerCalls++;
        res.end();
      });
      const client = await partialPost(
        port,
        sockets,
        "Transfer-Encoding: chunked\r\n",
        "1\r\n{\r\n"
      );
      let chunks = 0;
      const trickle = setInterval(() => {
        if (!client.socket.destroyed) {
          chunks++;
          client.socket.write("1\r\n \r\n");
        }
      }, 20);
      try {
        const response = await client.response;
        expect(response).toMatch(/^HTTP\/1\.1 408 /);
        expect(chunks).toBeGreaterThan(0);
        expect(providerCalls).toBe(0);
        expect(gate.snapshot().active).toBe(0);
      } finally {
        clearInterval(trickle);
      }
    });
  });

  it("releases a real aborted partial read before its deadline without forwarding raw parser errors", async () => {
    await withFixture(async ({ app, origin, port, sockets }) => {
      const gate = createAuthAdmissionGate({
        bodyReadDeadlineMs: 1_000,
        maxConcurrent: 1,
      });
      app.use("/session", gate.middleware);
      registerRequestBodyMiddleware(app);
      app.post("/session", (_req, res) => res.status(204).end());
      const errors: unknown[] = [];
      app.use(((error, _req, _res, _next) => {
        errors.push(error);
      }) as express.ErrorRequestHandler);
      const client = await partialPost(port, sockets);
      await vi.waitFor(() => expect(gate.snapshot().active).toBe(1));
      client.socket.destroy();
      await vi.waitFor(() => expect(gate.snapshot().active).toBe(0));
      expect((await validPost(origin)).status).toBe(204);
      expect(errors).toEqual([]);
    });
  });

  it.each([
    ["Content-Length: 1048577\r\n", 413, "Request body is too large"],
    [
      "Content-Length: 128\r\nContent-Encoding: gzip\r\n",
      415,
      "Unsupported request encoding",
    ],
  ] as const)(
    "rejects invalid framing before tracking a peer or leasing a slot: %s",
    async (headers, status, message) => {
      await withFixture(async ({ app, port, sockets }) => {
        const gate = createAuthAdmissionGate();
        app.use("/session", gate.middleware);
        registerRequestBodyMiddleware(app);
        app.post("/session", (_req, res) => res.status(204).end());
        const client = await partialPost(port, sockets, headers);
        const response = await client.response;
        expect(response).toMatch(new RegExp(`^HTTP/1\\.1 ${status} `));
        expect(response.split("\r\n\r\n")[1]).toBe(
          JSON.stringify({ error: message })
        );
        expect(gate.snapshot()).toEqual({ active: 0, trackedPeers: 0 });
      });
    }
  );

  it("clears completed-body deadlines without freeing deferred provider work on request close", async () => {
    await withFixture(async ({ app, origin }) => {
      const gate = createAuthAdmissionGate({
        bodyReadDeadlineMs: 50,
        maxConcurrent: 1,
      });
      let settle: (() => void) | undefined;
      let entered: (() => void) | undefined;
      const started = new Promise<void>(resolve => {
        entered = resolve;
      });
      app.use("/session", gate.middleware);
      registerRequestBodyMiddleware(app);
      app.post("/session", async (_req, res) => {
        await withAuthAdmissionWork(
          res,
          () =>
            new Promise<void>(resolve => {
              settle = resolve;
              entered?.();
            })
        );
        res.status(204).end();
      });
      const pending = validPost(origin);
      try {
        await started;
        await new Promise(resolve => setTimeout(resolve, 100));
        expect(gate.snapshot().active).toBe(1);
        expect((await validPost(origin)).status).toBe(429);
      } finally {
        settle?.();
        expect((await pending).status).toBe(204);
      }
      expect(gate.snapshot().active).toBe(0);
    });
  });

  it.each(["aborted", "close", "error"] as const)(
    "cleans up no-work request %s and releases exactly once",
    event => {
      const req = new EventEmitter() as EventEmitter & {
        socket: { remoteAddress: string };
        complete: boolean;
      };
      req.socket = { remoteAddress: "127.0.0.1" };
      req.complete = false;
      const res = new EventEmitter();
      const gate = createAuthAdmissionGate();
      gate.middleware(
        req as unknown as Request,
        res as Response,
        () => undefined
      );
      expect(gate.snapshot().active).toBe(1);
      req.emit(event, event === "error" ? new Error("synthetic") : undefined);
      res.emit("finish");
      res.emit("close");
      expect(gate.snapshot().active).toBe(0);
      for (const name of ["aborted", "close", "error"])
        expect(req.listenerCount(name)).toBe(0);
      for (const name of ["finish", "close", "error"])
        expect(res.listenerCount(name)).toBe(0);
    }
  );
});
