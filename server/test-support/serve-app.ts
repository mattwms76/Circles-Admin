import { createServer } from "node:http";
import type { Express } from "express";

/**
 * Listens on an ephemeral loopback port, hands the base URL to `run`, then
 * always closes the listener and any open connections (even when `run` throws).
 */
export async function serveApp(
  app: Express,
  run: (base: string) => Promise<void>
): Promise<void> {
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Test listener is unavailable");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close(error => (error ? reject(error) : resolve()))
    );
  }
}
