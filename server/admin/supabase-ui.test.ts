// Author: Grok
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import SupabaseLogin, {
  MEMORY_AUTH_OPTIONS,
} from "../../client/src/admin/SupabaseLogin";

describe("Supabase administrator sign-in", () => {
  it("keeps provider sessions out of persistent browser storage and URL parsing", () => {
    expect(MEMORY_AUTH_OPTIONS).toEqual({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    });
  });
  it("renders a disabled setup boundary without fake authenticated users or signup", () => {
    const html = renderToStaticMarkup(
      createElement(SupabaseLogin, { onSuccess: async () => {} })
    );
    expect(html).toContain("Supabase administrator sign-in");
    expect(html).toContain("Authenticator MFA is required");
    expect(html).toContain("explicitly linked by the database owner");
    expect(html).toContain('type="password"');
    expect(html).toContain("disabled");
    expect(html).not.toContain("Create account");
    expect(html).not.toContain("service_role");
  });
});
