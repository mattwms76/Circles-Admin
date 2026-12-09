/**
 * Best-effort LiveKit disconnect after an operator has already committed the
 * database change. The admin console does not mint tokens. When the same
 * LiveKit project is configured here, force-end deletes the room and removing
 * one co-host disconnects that participant. Missing configuration is a no-op:
 * Circles host reconcile still drops a co-host whose seat is no longer active.
 */

type LiveKitConfig = { apiUrl: string; apiKey: string; apiSecret: string };

function liveKitConfig(
  env: NodeJS.ProcessEnv = process.env
): LiveKitConfig | null {
  const url = env.LIVEKIT_URL?.trim();
  const apiKey = env.LIVEKIT_API_KEY?.trim();
  const apiSecret = env.LIVEKIT_API_SECRET?.trim();
  if (!url || !apiKey || !apiSecret) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    (parsed.protocol !== "wss:" && parsed.protocol !== "ws:") ||
    parsed.username ||
    parsed.password ||
    !parsed.host
  ) {
    return null;
  }
  return {
    apiUrl: `${parsed.protocol === "wss:" ? "https:" : "http:"}//${parsed.host}`,
    apiKey,
    apiSecret,
  };
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = Reflect.get(error, "status");
  const code = Reflect.get(error, "code");
  return status === 404 || code === "not_found";
}

async function roomClient(config: LiveKitConfig) {
  const { RoomServiceClient } = await import("livekit-server-sdk");
  return new RoomServiceClient(config.apiUrl, config.apiKey, config.apiSecret, {
    requestTimeout: 5_000,
  });
}

export async function deleteLiveKitRoomIfConfigured(
  streamId: number,
  env: NodeJS.ProcessEnv = process.env
): Promise<void> {
  const config = liveKitConfig(env);
  if (!config || !Number.isSafeInteger(streamId) || streamId < 1) return;
  try {
    await (await roomClient(config)).deleteRoom(`circles-live-${streamId}`);
  } catch (error) {
    if (!isNotFound(error)) {
      console.warn("[admin] LiveKit deleteRoom failed");
    }
  }
}

export async function removeLiveKitCohostIfConfigured(
  streamId: number,
  userId: number,
  env: NodeJS.ProcessEnv = process.env
): Promise<void> {
  const config = liveKitConfig(env);
  if (
    !config ||
    !Number.isSafeInteger(streamId) ||
    streamId < 1 ||
    !Number.isSafeInteger(userId) ||
    userId < 1
  ) {
    return;
  }
  try {
    await (
      await roomClient(config)
    ).removeParticipant(`circles-live-${streamId}`, `circles-user-${userId}`);
  } catch (error) {
    if (!isNotFound(error)) {
      console.warn("[admin] LiveKit removeParticipant failed");
    }
  }
}
