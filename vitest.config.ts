import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@fixtures": path.resolve(__dirname, "fixtures")
    }
  },
  test: {
    include: ["scripts/**/*.test.ts", "packages/*/test/**/*.test.ts"],
    environment: "node"
  }
});
