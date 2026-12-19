import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    conditions: ["palate-source"],
    alias: {
      "@fixtures": path.resolve(__dirname, "fixtures"),
      "@palate/ir": path.resolve(__dirname, "packages/ir/src/index.ts"),
      "@palate/graph": path.resolve(__dirname, "packages/graph/src/index.ts"),
      "@palate/store": path.resolve(__dirname, "packages/store/src/index.ts"),
      "@palate/solver": path.resolve(__dirname, "packages/solver/src/index.ts"),
      "@palate/dissect": path.resolve(__dirname, "packages/dissect/src/index.ts"),
      "@palate/agent": path.resolve(__dirname, "packages/agent/src/index.ts")
    }
  },
  test: {
    include: ["scripts/**/*.test.ts", "packages/*/test/**/*.test.ts"],
    environment: "node"
  }
});
