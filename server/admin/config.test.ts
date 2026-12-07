// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getAdminConfigurationStatus,
  getAdminPoolConfig,
  isAllowedAdminOrigin,
  trustedAdminPublicHttpsOrigin,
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

  it("fails closed for public HTTP origins while retaining explicitly configured loopback development origins", () => {
    const productionLikeEnv = {
      NODE_ENV: "production",
      CIRCLES_ADMIN_FRONTEND_ORIGINS: [
        "http://admin.example.test",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://[::1]:5173",
      ].join(","),
    };
    expect(
      isAllowedAdminOrigin("http://admin.example.test", productionLikeEnv)
    ).toBe(false);
    expect(
      isAllowedAdminOrigin("http://localhost:5173", productionLikeEnv)
    ).toBe(true);
    expect(
      isAllowedAdminOrigin("http://127.0.0.1:5173", productionLikeEnv)
    ).toBe(true);
    expect(isAllowedAdminOrigin("http://[::1]:5173", productionLikeEnv)).toBe(
      true
    );
    expect(
      isAllowedAdminOrigin("http://localhost.evil:5173", productionLikeEnv)
    ).toBe(false);
  });

  it("requires an allowlisted explicit HTTPS public origin before HSTS can be enabled", () => {
    const env = {
      CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test",
      CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "https://admin.example.test",
    };
    expect(trustedAdminPublicHttpsOrigin(env)).toBe(
      "https://admin.example.test"
    );
    expect(
      trustedAdminPublicHttpsOrigin({
        CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test",
        CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "http://localhost:5173",
      })
    ).toBeNull();
    expect(
      trustedAdminPublicHttpsOrigin({
        CIRCLES_ADMIN_FRONTEND_ORIGIN: "https://admin.example.test",
        CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN: "https://different.example.test",
      })
    ).toBeNull();
  });
});
