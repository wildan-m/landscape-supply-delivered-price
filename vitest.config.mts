import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // Next.js resolves "server-only" to an empty module on the server; tests run server code directly.
      "server-only": path.resolve(import.meta.dirname, "tests/helpers/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    globalSetup: ["tests/global-setup.ts"],
    // One throwaway PostgreSQL server is shared, so test files run one after another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      APP_SECRET: "test-app-secret-0123456789abcdef0123456789abcdef",
      APP_URL: "http://localhost:3215",
      // Tests always price with the bundled ZIP table unless a test opts into Google with a stubbed fetch.
      GOOGLE_MAPS_API_KEY: "",
      STORAGE_DRIVER: "local",
    },
  },
});
