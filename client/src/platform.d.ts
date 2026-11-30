export {};
declare global {
  interface Window {
    __CIRCLES_ADMIN_CONFIG__?: {
      projectId: string;
      oauthPortalUrl: string;
    };
  }
}
