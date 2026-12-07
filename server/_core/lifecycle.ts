// Author: Grok
export interface ShutdownServer {
  close(callback: (error?: Error) => void): void;
}

export interface ShutdownControl {
  on(signal: "SIGTERM" | "SIGINT", listener: () => void): void;
}

export interface ShutdownDependencies {
  server: ShutdownServer;
  closePool: () => Promise<void>;
  onDrain?: () => void;
  exit?: (code: number) => void;
  timeoutMs?: number;
}

/**
 * First SIGTERM or SIGINT stops new readiness, closes the HTTP server, then
 * closes the pool once. A second signal or the drain timeout exits immediately.
 */
export function attachShutdown(
  control: ShutdownControl,
  dependencies: ShutdownDependencies
): void {
  const exit = dependencies.exit ?? ((code: number) => process.exit(code));
  const timeoutMs = dependencies.timeoutMs ?? 10_000;
  let draining = false;
  let poolClosed = false;

  const force = () => exit(1);

  const begin = () => {
    if (draining) {
      force();
      return;
    }
    draining = true;
    dependencies.onDrain?.();
    const timer = setTimeout(force, timeoutMs);
    timer.unref?.();
    dependencies.server.close(error => {
      const finish = (code = error ? 1 : 0) => {
        clearTimeout(timer);
        exit(code);
      };
      if (poolClosed) {
        finish();
        return;
      }
      poolClosed = true;
      Promise.resolve()
        .then(() => dependencies.closePool())
        .then(
          () => finish(),
          () => finish(1)
        );
    });
  };

  control.on("SIGTERM", begin);
  control.on("SIGINT", begin);
}
