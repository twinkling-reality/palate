import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

function readLocalStoreSnapshot(storeDir: string): Record<string, unknown> {
  if (!fs.existsSync(storeDir)) {
    return {
      isLocalStore: false,
      sources: [],
      skills: [],
      trajectories: [],
      checks: [],
      craftProgress: []
    };
  }

  const sources: unknown[] = [];
  const seenSourceIds = new Set<string>();
  const skills: unknown[] = [];
  const seenSkillIds = new Set<string>();
  const trajectories: unknown[] = [];
  const checks: unknown[] = [];
  const craftProgress: unknown[] = [];

  const dbPath = path.join(storeDir, "palate.db");
  if (fs.existsSync(dbPath)) {
    const db = new DatabaseSync(dbPath, { open: true, readOnly: true });
    try {
      for (const row of db.prepare("SELECT ir_json FROM sources_view").all() as Array<{
        ir_json: string;
      }>) {
        const parsed = JSON.parse(row.ir_json) as { source?: { id?: string } };
        if (parsed?.source?.id && !seenSourceIds.has(parsed.source.id)) {
          seenSourceIds.add(parsed.source.id);
          sources.push(parsed);
        }
      }
      for (const row of db.prepare("SELECT skill_json FROM skills_view").all() as Array<{
        skill_json: string;
      }>) {
        const parsed = JSON.parse(row.skill_json) as { sourceId?: string };
        if (parsed?.sourceId && !seenSkillIds.has(parsed.sourceId)) {
          seenSkillIds.add(parsed.sourceId);
          skills.push(parsed);
        }
      }
      for (const row of db
        .prepare("SELECT trajectory_json FROM trajectories_view ORDER BY recorded_at DESC")
        .all() as Array<{ trajectory_json: string }>) {
        trajectories.push(JSON.parse(row.trajectory_json));
      }
      for (const row of db.prepare("SELECT check_json FROM checks_view").all() as Array<{
        check_json: string;
      }>) {
        checks.push(JSON.parse(row.check_json));
      }
      for (const row of db.prepare("SELECT record_json FROM craft_progress_view").all() as Array<{
        record_json: string;
      }>) {
        craftProgress.push(JSON.parse(row.record_json));
      }
    } finally {
      db.close();
    }
  }

  for (const file of fs.readdirSync(storeDir).sort()) {
    if (!file.endsWith(".ir.json")) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(storeDir, file), "utf8")) as {
        source?: { id?: string };
      };
      if (parsed?.source?.id && !seenSourceIds.has(parsed.source.id)) {
        seenSourceIds.add(parsed.source.id);
        sources.push(parsed);
      }
    } catch {
      // Ignore malformed drop-in JSON
    }
  }

  const skillsFile = path.join(storeDir, "local-skills.json");
  if (fs.existsSync(skillsFile)) {
    try {
      const list = JSON.parse(fs.readFileSync(skillsFile, "utf8")) as Array<{ sourceId?: string }>;
      if (Array.isArray(list)) {
        for (const item of list) {
          if (item?.sourceId && !seenSkillIds.has(item.sourceId)) {
            seenSkillIds.add(item.sourceId);
            skills.push(item);
          }
        }
      }
    } catch {
      // Ignore malformed local skills JSON
    }
  }

  return {
    isLocalStore: true,
    sources,
    skills,
    trajectories,
    checks,
    craftProgress
  };
}

/**
 * Serves strictly local sovereign artifacts from gitignored `.palate/store/`:
 * - `/api/palate/snapshot` -> read-only SQLite WAL ledger + local drop-in files.
 *
 * When `.palate/store/` is absent (public/CI build), returns `{ isLocalStore: false, ... }`
 * so the visualizer runs cleanly on verified public fixtures alone.
 */
function palateLocalStorePlugin(): Plugin {
  const storeDir = path.resolve(__dirname, "../../.palate/store");
  return {
    name: "palate-local-store",
    configureServer(server) {
      server.middlewares.use("/api/palate/snapshot", (_req, res) => {
        res.setHeader("Content-Type", "application/json");
        try {
          res.end(JSON.stringify(readLocalStoreSnapshot(storeDir)));
        } catch {
          res.end(
            JSON.stringify({
              isLocalStore: false,
              sources: [],
              skills: [],
              trajectories: [],
              checks: [],
              craftProgress: []
            })
          );
        }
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
  }
});
