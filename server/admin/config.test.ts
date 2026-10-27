import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getAdminConfigurationStatus,
  getAdminPoolConfig,
  isAllowedAdminOrigin,
} from "./config";

afterEach(() => vi.unstubAllEnvs());

describe("admin credential policy", () => {
  it("does not treat DATABASE_URL or a MySQL starter setting as admin credentials", () => {
    const status = getAdminConfigurationStatus({
      DATABASE_URL: "mysql://starter",
      CIRCLES_ADMIN_DATABASE_URL: "",
    });
    expect(status).toEqual({
      configured: false,
      message: "Admin database credentials are not configured",
    });
  });

  it("builds only a TLS-verified PostgreSQL pool config from the dedicated URL", () => {
    const config = getAdminPoolConfig({
      CIRCLES_ADMIN_DATABASE_URL:
        "postgresql://circles_admin_runtime:unit-only-password@db.example.test:5432/circles",
    });
    expect(config).toMatchObject({
      host: "db.example.test",
      port: 5432,
      database: "circles",
      user: "circles_admin_runtime",
      max: 5,
    });
    expect(config.ssl).toMatchObject({
      rejectUnauthorized: true,
      servername: "db.example.test",
    });
    expect(config.connectionString).toBeUndefined();
  });

  it("rejects the database owner and the mobile runtime", () => {
    for (const user of [
      "postgres",
      "postgres.vvclcsqletcxzoaayqzq",
      "circles_app_runtime",
      "service_role",
    ]) {
      expect(
        getAdminConfigurationStatus({
          CIRCLES_ADMIN_DATABASE_URL: `postgresql://${user}:unit-only-password@db.example.test:5432/circles`,
        })
      ).toEqual({
        configured: false,
        message: "Admin database configuration is invalid",
      });
    }
  });

  it("fails closed on incomplete dedicated credentials", () => {
    expect(
      getAdminConfigurationStatus({
        CIRCLES_ADMIN_DATABASE_URL:
          "postgresql://admin@db.example.test/circles",
      })
    ).toEqual({
      configured: false,
      message: "Admin database configuration is invalid",
    });
  });

  it("allows mutations only from exact configured frontend origins", () => {
    const env = { CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test" };
    expect(isAllowedAdminOrigin("https://admin.example.test", env)).toBe(true);
    expect(isAllowedAdminOrigin("https://admin.example.test.evil", env)).toBe(
      false
    );
    expect(isAllowedAdminOrigin("https://admin.example.test/path", env)).toBe(
      false
    );
    expect(isAllowedAdminOrigin(undefined, env)).toBe(false);
  });
});
