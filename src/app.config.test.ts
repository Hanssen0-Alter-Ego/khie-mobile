import type { ExpoConfig } from "expo/config";
import { afterEach, expect, it, vi } from "vitest";

import { expo } from "../app.json";

afterEach(() => vi.unstubAllEnvs());

it.each([undefined, "0", "1"])("resolves Android identity for KHIE_TEST_APK=%s", async (flag) => {
  vi.stubEnv("KHIE_TEST_APK", flag);
  vi.stubEnv("KHIE_BUILD_COMMIT", "fixture");
  vi.resetModules();
  const { default: configure } = await import("../app.config");
  const app = configure({
    config: expo as ExpoConfig,
    projectRoot: process.cwd(),
    staticConfigPath: null,
    packageJsonPath: null,
  });

  expect(app.name).toBe("Khie Native Signing Diagnostics");
  expect(app.android?.package).toBe("com.hanssen0.khiemobile.diagnostics.sphincs");
  expect(app.android?.intentFilters).toEqual([]);
  expect(app.android?.blockedPermissions).toContain("android.permission.INTERNET");
});
