import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPalateMcpServer } from "../src/mcp.js";
import { runCli } from "../src/cli.js";

const __dirname = resolve(fileURLToPath(import.meta.url), "..");
const REPO_ROOT = resolve(__dirname, "../../..");

const tempDirs: string[] = [];
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "palate-dissect-file-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Track D: palate dissect file CLI and palate_dissect_file MCP tool", () => {
  it("dissects local prose and timeline files via CLI auto-detecting medium and running checks", async () => {
    const dir = makeDir();
    const storeDir = makeDir();

    const mdPath = join(dir, "NOTES.md");
    writeFileSync(mdPath, "# Notes\n\nPlain checks run offline. Zero filler words appear here.\n", "utf8");

    const edlPath = join(dir, "cut.edl");
    writeFileSync(
      edlPath,
      [
        "TITLE: TEST",
        "FCM: NON-DROP FRAME",
        "001  A001     V     C        00:00:00:00 00:00:02:00 01:00:00:00 01:00:02:00",
        "002  A002     V     C        00:00:02:00 00:00:04:00 01:00:02:00 01:00:04:00"
      ].join("\n"),
      "utf8"
    );

    const proseCli = await runCli(["dissect", "file", mdPath], { repoRoot: REPO_ROOT, storeDir });
    expect(proseCli.exitCode).toBe(0);
    const proseJson = JSON.parse(proseCli.stdout);
    expect(proseJson.medium).toBe("prose_doc");
    expect(proseJson.observation.payload.medium).toBe("prose_doc");
    expect(proseJson.checkResults.every((c: { pass: boolean }) => c.pass)).toBe(true);

    const edlCli = await runCli(["dissect", "file", edlPath], { repoRoot: REPO_ROOT, storeDir });
    expect(edlCli.exitCode).toBe(0);
    const edlJson = JSON.parse(edlCli.stdout);
    expect(edlJson.medium).toBe("timeline_cut");
    expect(edlJson.observation.payload.shots).toHaveLength(2);
  });

  it("exposes palate_dissect_file over MCP JSON-RPC", async () => {
    const dir = makeDir();
    const storeDir = makeDir();
    const mdPath = join(dir, "DRAFT.md");
    writeFileSync(mdPath, "# Draft\n\nWe are delighted to unlock a feature \u2014 seamlessly.\n", "utf8");

    const { server, registeredTools } = createPalateMcpServer({ repoRoot: REPO_ROOT, storeDir });
    expect(registeredTools).toContain("palate_dissect_file");

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "palate-file-client", version: "0.6.0" });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const res = await client.callTool({
      name: "palate_dissect_file",
      arguments: { filePath: mdPath }
    });
    expect(res.isError).toBeFalsy();
    const body = JSON.parse((res.content as Array<{ text: string }>)[0]!.text);
    expect(body.medium).toBe("prose_doc");
    expect(body.checkResults.some((c: { kind: string; pass: boolean }) => c.kind === "no_em_dash" && !c.pass)).toBe(true);

    await client.close();
    await server.close();
  });
});
