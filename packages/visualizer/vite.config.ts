import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DesignIR, PreferenceTrajectory } from "@palate/ir";
import {
  handleCalibrateChoice,
  handleDistillExport,
  handleGetNextCalibrationPair,
  handleStandingUpdate,
  handleTrajectorySupersede,
  handleUrlDissect,
  readLocalStoreSnapshot,
  type PalateStoreConstructor
} from "./server/localStoreApi.js";

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 4_000_000) {
        reject(new Error("Request body exceeded 4MB limit."));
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
 * Serves strictly local sovereign endpoints backed by gitignored `.palate/store/`:
 * - `GET /api/palate/snapshot` -> read-only SQLite WAL ledger + local drop-in files.
 * - `POST /api/palate/standing` -> toggle `taste` vs `record_only` standing in `palate.db`.
 * - `POST /api/palate/supersede` -> mark a trajectory superseded in `palate.db`.
 * - `POST /api/palate/dissect` -> live CDP (+ optional VLM) URL dissection into `palate.db`.
 * - `POST /api/palate/calibrate` -> cold-start A/B trajectory recording + check activation.
 * - `POST /api/palate/distill` -> export zero-leakage DPO JSONL + TRL/Axolotl LoRA configs.
 *
 * All Node-only workspace packages are dynamically loaded via `server.ssrLoadModule` so
 * `vite build` produces clean browser-only chunks with zero Node polyfill bloat.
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

      server.middlewares.use("/api/palate/dissect", (req, res) => {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "Method not allowed. Use POST." });
          return;
        }
        Promise.all([
          readJsonBody(req),
          server.ssrLoadModule("@palate/store"),
          server.ssrLoadModule("@palate/dissect"),
          server.ssrLoadModule("@palate/agent")
        ])
          .then(async ([payload, storeMod, dissectMod, agentMod]) => {
            const StoreCtor = storeMod.PalateStore as PalateStoreConstructor;
            const out = await handleUrlDissect(storeDir, payload, StoreCtor, {
              autoInitStore: true,
              dissectFn: async (url, opts) => {
                if (opts.useVlm && typeof agentMod.dissectUrlWithVlm === "function") {
                  const vlmRes = (await agentMod.dissectUrlWithVlm(url, { name: opts.name })) as {
                    ir: DesignIR;
                  };
                  return vlmRes.ir;
                }
                const raw = (await dissectMod.dissectLiveUrl(url, { name: opts.name })) as DesignIR;
                return dissectMod.sanitizeIRForPublicExport(raw) as DesignIR;
              }
            });
            sendJson(res, out.status, out.body);
          })
          .catch((err) => {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      });

      server.middlewares.use("/api/palate/calibration/next", (req, res) => {
        if (req.method !== "GET") {
          sendJson(res, 405, { ok: false, error: "Method not allowed. Use GET." });
          return;
        }
        Promise.all([
          server.ssrLoadModule("@palate/store"),
          server.ssrLoadModule("@palate/solver")
        ])
          .then(async ([storeMod, solverMod]) => {
            const StoreCtor = storeMod.PalateStore as PalateStoreConstructor;
            const out = await handleGetNextCalibrationPair(storeDir, StoreCtor, {
              deps: {
                createInitialTastePosterior: solverMod.createInitialTastePosterior,
                selectNextCalibrationPair: solverMod.selectNextCalibrationPair
              }
            });
            sendJson(res, out.status, out.body);
          })
          .catch((err) => {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      });

      server.middlewares.use("/api/palate/calibrate", (req, res) => {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "Method not allowed. Use POST." });
          return;
        }
        Promise.all([
          readJsonBody(req),
          server.ssrLoadModule("@palate/store"),
          server.ssrLoadModule("@palate/ir"),
          server.ssrLoadModule("@palate/solver")
        ])
          .then(async ([payload, storeMod, irMod, solverMod]) => {
            const StoreCtor = storeMod.PalateStore as PalateStoreConstructor;
            const out = await handleCalibrateChoice(storeDir, payload, StoreCtor, {
              autoInitStore: true,
              deps: {
                parseRenderedObservation: irMod.parseRenderedObservation,
                parsePreferenceTrajectory: irMod.parsePreferenceTrajectory,
                computeCrossMediumDiff: solverMod.computeCrossMediumDiff,
                computePerceptualField: solverMod.computePerceptualField,
                computePerceptualVector: solverMod.computePerceptualVector,
                createInitialTastePosterior: solverMod.createInitialTastePosterior,
                selectNextCalibrationPair: solverMod.selectNextCalibrationPair,
                updateTastePosterior: solverMod.updateTastePosterior,
                synthesizeAndGateCheck: solverMod.synthesizeAndGateCheck,
                listCheckKinds: (m) => solverMod.DEFAULT_MEDIUM_REGISTRY.listCheckKinds(m)
              }
            });
            sendJson(res, out.status, out.body);
          })
          .catch((err) => {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          });
      });

      server.middlewares.use("/api/palate/distill", (req, res) => {
        if (req.method !== "POST") {
          sendJson(res, 405, { ok: false, error: "Method not allowed. Use POST." });
          return;
        }
        Promise.all([
          readJsonBody(req),
          server.ssrLoadModule("@palate/store"),
          server.ssrLoadModule("@palate/ir"),
          server.ssrLoadModule("@palate/agent")
        ])
          .then(async ([payload, storeMod, irMod, agentMod]) => {
            const StoreCtor = storeMod.PalateStore as PalateStoreConstructor;
            const out = await handleDistillExport(storeDir, payload, StoreCtor, {
              autoInitStore: true,
              parsePreferenceTrajectory: irMod.parsePreferenceTrajectory,
              prepareDistillFn: async (trajs: readonly PreferenceTrajectory[], opts) => {
                const bundle = await agentMod.prepareDistillationBundle(trajs, opts);
                return {
                  outDir: bundle.outDir,
                  files: bundle.files as Record<string, string>,
                  health: bundle.health as Record<string, unknown>
                };
              }
            });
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
    conditions: ["palate-source"],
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
