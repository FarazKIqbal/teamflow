import { defineConfig } from "vitest/config";
// The database suite migrates a real PostgreSQL before it runs, so hooks get more than the default 10s
export default defineConfig({ test: { fileParallelism: false, environment: "node", hookTimeout: 60_000, testTimeout: 30_000 } });
