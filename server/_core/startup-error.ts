/**
 * A startup failure whose message is safe to print: it names the setting and
 * the rule, never a value. Anything else that stops startup (a driver error, a
 * bad connection string) may carry secrets, so it is reduced to a fixed line.
 */
export class StartupConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StartupConfigurationError";
  }
}

export function startupFailureMessage(error: unknown): string {
  return error instanceof StartupConfigurationError
    ? `Circles admin startup failed: ${error.message}`
    : "Circles admin startup failed";
}
