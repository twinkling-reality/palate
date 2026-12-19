import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  handleStandingUpdate,
  handleTrajectorySupersede,
  readLocalStoreSnapshot,
  type PalateStoreConstructor
} from "./server/localStoreApi.js";

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2_000_000) {
        reject(new Error("Request body exceeded 2MB limit."));
      }
    });
    req.on("end", () => {
      try {
        resolve(raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

/**
 * Serves strictly local sovereign artifacts from gitignored `.palate/store/`:
 * - `GET /api/palate/snapshot` -> read-only SQLite WAL ledger + local drop-in files.
 * - `POST /api/palate/standing` -> toggle `taste` vs `record_only` standing in `palate.db`.
 * - `POST /api/palate/supersede` -> mark a trajectory superseded in `palate.db`.
 *
 * When `.palate/store/` is absent (public/CI build), GET returns `{ isLocalStore: false, writable: false }`
 * and POST endpoints gracefully return HTTP 403 read-only status.
 */
function palateLocalStorePlugin(): Plugin {
  const storeDir = path.resolve(__dirname, "../../.palate/store");
  return {
    name: "palate-local-store",
    configureServer(server) {
      server.middlewares.use("/api/palate/snapshot", (_req, res) => {
        try {
          sendJson(res, 200, readLocalStoreSnapshot(storeDir) as unknown as Record<string, unknown>);
        } catch {
          sendJson(res, 200, {
            isLocalStore: false,
            writable: false,
            sources: [],
            skills: [],
            trajectories: [],
            checks: [],
            craftProgress: []
          });
        }
      });

      server.middlewares.use("/api/palate/standing", (req, res) => {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "Method not allowed. Use POST." });
          return;
        }
        Promise.all([readJsonBody(req), server.ssrLoadModule("@palate/store")])
          .then(([payload, mod]) => {
            const StoreCtor = mod.PalateStore as PalateStoreConstructor;
            const out = handleStandingUpdate(storeDir, payload, StoreCtor);
            sendJson(res, out.status, out.body);
          })
          .catch((err) => {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      });

      server.middlewares.use("/api/palate/supersede", (req, res) => {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "Method not allowed. Use POST." });
          return;
        }
        Promise.all([readJsonBody(req), server.ssrLoadModule("@palate/store")])
          .then(([payload, mod]) => {
            const StoreCtor = mod.PalateStore as PalateStoreConstructor;
            const out = handleTrajectorySupersede(storeDir, payload, StoreCtor);
            sendJson(res, out.status, out.body);
          })
          .catch((err) => {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      });
    }
  };
}

export default defineConfig({
  plugins: [react(), palateLocalStorePlugin()],
  server: {
    port: 4173,
    strictPort: true,
    fs: {
      allow: [path.resolve(__dirname, "../..")]
    }
  },
  resolve: {
    alias: {
      "@fixtures": path.resolve(__dirname, "../../fixtures")
    }
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react") || id.includes("node_modules/react-dom")) {
            return "vendor-react";
          }
          if (id.includes("node_modules/zod")) {
            return "vendor-zod";
          }
          if (
            id.includes("/packages/ir/") ||
            id.includes("/packages/graph/") ||
            id.includes("/packages/solver/")
          ) {
            return "palate-core";
          }
          if (id.includes("/fixtures/")) {
            return "palate-fixtures";
          }
          return undefined;
        }
      }
    }
  }
});
