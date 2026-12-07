// Author: Grok
// Only these public values may reach the browser. Never serialize process.env.
export function publicPlatformConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    projectId: env.CIRCLES_ADMIN_APP_ID ?? "",
    oauthPortalUrl: env.CIRCLES_ADMIN_OAUTH_PORTAL_URL ?? "",
  };
}

export function publicPlatformScript(
  env: NodeJS.ProcessEnv = process.env
): string {
  const json = JSON.stringify(publicPlatformConfig(env)).replaceAll(
    "<",
    "\\u003c"
  );
  return `window.__CIRCLES_ADMIN_CONFIG__=${json};`;
}
