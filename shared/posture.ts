// Author: Grok
/**
 * System posture: four binary signals answering "is anything wrong right now".
 *
 * Each is ternary on purpose (ok / warn / unknown), because a console that
 * guesses is worse than one that admits it cannot tell. "unknown" always carries
 * a reason an operator can act on.
 */
export type PostureState = "ok" | "warn" | "unknown";

export type PostureSignal = {
  state: PostureState;
  /** One line an operator can read without opening anything. */
  detail: string;
  /** Where to go to act on it, if the console has a page for it. */
  href?: string;
};

export type SystemPosture = {
  database: PostureSignal & {
    waitingClients?: number;
    totalConnections?: number;
  };
  schemaDrift: PostureSignal & { findings?: number };
  sessions: PostureSignal & { active?: number; pendingPurge?: number };
  backup: PostureSignal & { lastSuccessAt?: string | null };
  checkedAt: string;
};
