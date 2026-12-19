import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPalateMcpServer } from "../src/mcp.js";
import { runCli } from "../src/cli.js";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const REPO_ROOT = resolve(__dirname, "../../..");

describe("@palate/agent MCP server and CLI", () => {
  it("serves all 6 MCP tools over JSON-RPC, compiles hybrid briefs, records trajectories with quiet craft notes, and composes modules", async () => {
    const tempStoreDir = mkdtempSync(join(tmpdir(), "palate-mcp-test-"));
    try {
      const { server, registeredTools } = createPalateMcpServer({
        repoRoot: REPO_ROOT,
        storeDir: tempStoreDir
      });

      expect(registeredTools).toEqual([
        "palate_get_brief",
        "palate_verify_render",
        "palate_record_trajectory",
        "palate_dissect_url",
        "palate_dissect_file",
        "palate_compose",
        "palate_list_graph",
        "palate_fix_render",
        "palate_doctor",
        "palate_export_tokens",
        "palate_diff_renders"
      ]);

      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "palate-test-client", version: "0.4.0" });

      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

      const listed = await client.listTools();
      expect(listed.tools.map((t) => t.name).sort()).toEqual([...registeredTools].sort());

      const briefRes = await client.callTool({
        name: "palate_get_brief",
        arguments: {
          task: "Design a clean docked inspection sheet with Clear and Done actions",
          platform: "web",
          surface: "docked_sheet",
          polarity: "light"
        }
      });
      const briefText = (briefRes.content as Array<{ text: string }>)[0]!.text;
      expect(briefText).toContain("# Palate Design Brief");
      expect(briefText).toContain("Retrieved Preference Trajectories");
      expect(briefText.includes("\u2014")).toBe(false);

      const composeRes = await client.callTool({
        name: "palate_compose",
        arguments: {
          id: "ir:test-composite",
          name: "Test Composite",
          visual: "src:linear",
          typography: "src:vercel",
          layout: "src:linear",
          components: "src:cursor",
          motion: "src:linear",
          voice: "src:granola",
          reconcile: true
        }
      });
      expect(composeRes.isError).toBeFalsy();
      const composeJson = JSON.parse((composeRes.content as Array<{ text: string }>)[0]!.text);
      expect(composeJson.resolvedIR.source.kind).toBe("composite");
      expect(composeJson.summary.failed).toBe(0);

      const recordRes = await client.callTool({
        name: "palate_record_trajectory",
        arguments: {
          ownerWords: "Remove middle dots from header status copy.",
          beforeSummary: "Header status used middle dots between fields.",
          afterSummary: "Header status used plain space separation.",
          platform: "web",
          surface: "workspace_header",
          productType: "developer_workbench",
          ontologyTags: ["words.voice"],
          craftConceptIds: ["craft:space-over-dividers"],
          beforeHtml:
            '<html><body style="margin:0;background:#eaeaea;color:#050505"><p>Dark \u00b7 Verified</p></body></html>',
          afterHtml:
            '<html><body style="margin:0;background:#eaeaea;color:#050505"><p>Dark polarity, verified</p></body></html>',
          candidateCheckKinds: ["no_middle_dots"]
        }
      });
      expect(recordRes.isError).toBeFalsy();
      const recJson = JSON.parse((recordRes.content as Array<{ text: string }>)[0]!.text);
      expect(recJson.trajectoryId).toMatch(/^traj:/);
      expect(recJson.activatedChecks).toContain("no_middle_dots");
      expect(recJson.quietCraftNote).toContain("Craft principle:");
      expect(recJson.quietCraftNote.includes("\u2014")).toBe(false);

      const graphRes = await client.callTool({
        name: "palate_list_graph",
        arguments: {}
      });
      const graphJson = JSON.parse((graphRes.content as Array<{ text: string }>)[0]!.text);
      expect(graphJson.counts.activeSources).toBe(14);
      expect(graphJson.counts.trajectories).toBeGreaterThanOrEqual(6);

      const doctorRes = await client.callTool({
        name: "palate_doctor",
        arguments: { skipLocalProbe: true }
      });
      expect(doctorRes.isError).toBeFalsy();
      const doctorJson = JSON.parse((doctorRes.content as Array<{ text: string }>)[0]!.text);
      expect(doctorJson.ok).toBe(true);
      expect(doctorJson.workspaceStore.integrity.ok).toBe(true);

      const tokensRes = await client.callTool({
        name: "palate_export_tokens",
        arguments: { format: "css", polarity: "light", accentHex: "#386a34" }
      });
      expect(tokensRes.isError).toBeFalsy();
      const tokensCss = (tokensRes.content as Array<{ text: string }>)[0]!.text;
      expect(tokensCss).toContain("--palate-ground:");
      expect(tokensCss).toContain("@media (prefers-reduced-motion: reduce)");

      await client.close();
      await server.close();
    } finally {
      rmSync(tempStoreDir, { recursive: true, force: true });
    }
  }, 20000);

  it("executes CLI brief, compose, export-dtcg, and export-dpo commands cleanly", async () => {
    const tempStoreDir = mkdtempSync(join(tmpdir(), "palate-cli-test-"));
    try {
      const briefOut = await runCli(
        ["brief", "--task", "Build a crisp table inspector", "--platform", "web"],
        { repoRoot: REPO_ROOT, storeDir: tempStoreDir }
      );
      expect(briefOut.exitCode).toBe(0);
      expect(briefOut.stdout).toContain("# Palate Design Brief");
      expect(briefOut.stdout.includes("\u2014")).toBe(false);

      const dtcgOut = await runCli(["export-dtcg", "src:linear"], {
        repoRoot: REPO_ROOT,
        storeDir: tempStoreDir
      });
      expect(dtcgOut.exitCode).toBe(0);
      const dtcg = JSON.parse(dtcgOut.stdout);
      expect(dtcg.color.ground.$type).toBe("color");

      const dpoOut = await runCli(["export-dpo"], {
        repoRoot: REPO_ROOT,
        storeDir: tempStoreDir
      });
      expect(dpoOut.exitCode).toBe(0);
      const lines = dpoOut.stdout.trim().split("\n").filter(Boolean);
      expect(lines.length).toBeGreaterThanOrEqual(5);

      const sessDir = mkdtempSync(join(tmpdir(), "palate-cli-watch-"));
      try {
        writeFileSync(
          join(sessDir, "chat.jsonl"),
          [
            JSON.stringify({ id: "w1", timestamp: "2026-12-18T14:00:00.000Z", originKind: "human", text: "Create sidebar." }),
            JSON.stringify({
              id: "w2",
              timestamp: "2026-12-18T14:02:00.000Z",
              originKind: "human",
              text: "Remove drop shadow and align sidebar buttons on one axis.",
              touchedUiFiles: ["Sidebar.tsx"]
            })
          ].join("\n") + "\n",
          "utf8"
        );
        const watchOut = await runCli(["watch", "--dir", sessDir, "--once"], {
          repoRoot: REPO_ROOT,
          storeDir: tempStoreDir
        });
        expect(watchOut.exitCode).toBe(0);
        const watchJson = JSON.parse(watchOut.stdout) as { trajectoriesRecorded: number };
        expect(watchJson.trajectoriesRecorded).toBe(1);
      } finally {
        rmSync(sessDir, { recursive: true, force: true });
      }
    } finally {
      rmSync(tempStoreDir, { recursive: true, force: true });
    }
  });

  it("handles cross-medium brief retrieval and trajectory recording with check synthesis over MCP", async () => {
    const tempStoreDir = mkdtempSync(join(tmpdir(), "palate-mcp-cross-"));
    try {
      const { server } = createPalateMcpServer({
        repoRoot: REPO_ROOT,
        storeDir: tempStoreDir
      });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "palate-cross-client", version: "0.4.0" });
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

      const briefRes = await client.callTool({
        name: "palate_get_brief",
        arguments: {
          task: "Tighten video edit pacing and trim held frames",
          platform: "video_timeline",
          surface: "rough_cut",
          medium: "timeline_cut"
        }
      });
      const briefText = (briefRes.content as Array<{ text: string }>)[0]!.text;
      expect(briefText).toContain("traj:public:timeline-held-frame");
      expect(briefText).toContain("max_held_frame_ms");

      const recRes = await client.callTool({
        name: "palate_record_trajectory",
        arguments: {
          ownerWords: "Duck music below speech and cap true peak below -1 dBTP.",
          beforeSummary: "Music sat 4 dB below voice with -0.1 dBTP peaks.",
          afterSummary: "Music ducked 14 dB below voice with -1.4 dBTP true peak at -16 LUFS.",
          platform: "audio_daw",
          surface: "master_bus",
          productType: "narration_mix",
          medium: "audio_mix",
          ontologyTags: ["sound"],
          beforePayload: {
            medium: "audio_mix",
            lufs: -11.5,
            truePeakDb: -0.1,
            speechToMusicDb: 4.0,
            silenceGapMs: 850,
            stemBalance: { speech: 0, music: -4.0 }
          },
          afterPayload: {
            medium: "audio_mix",
            lufs: -16.0,
            truePeakDb: -1.4,
            speechToMusicDb: 14.0,
            silenceGapMs: 300,
            stemBalance: { speech: 0, music: -14.0 }
          }
        }
      });
      expect(recRes.isError).toBeFalsy();
      const recJson = JSON.parse((recRes.content as Array<{ text: string }>)[0]!.text);
      expect(recJson.activatedChecks).toContain("integrated_loudness_lufs");
      expect(recJson.activatedChecks).toContain("true_peak_ceiling_db");
      expect(recJson.activatedChecks).toContain("speech_music_ducking_db");

      await client.close();
      await server.close();
    } finally {
      rmSync(tempStoreDir, { recursive: true, force: true });
    }
  });
});
