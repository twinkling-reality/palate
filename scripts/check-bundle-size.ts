import { existsSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_CHUNK_BYTES = 500_000;

export interface BundleAssetSize {
  file: string;
  bytes: number;
  kb: number;
}

export interface BundleSizeReport {
  ok: boolean;
  assetsDir: string;
  maxBytes: number;
  files: BundleAssetSize[];
  oversized: BundleAssetSize[];
  reason?: string;
}

export function checkBundleSizes(
  assetsDir: string,
  maxBytes = MAX_CHUNK_BYTES
): BundleSizeReport {
  const resolvedDir = resolve(assetsDir);
  if (!existsSync(resolvedDir)) {
    return {
      ok: false,
      assetsDir: resolvedDir,
      maxBytes,
      files: [],
      oversized: [],
      reason: `Visualizer build assets directory does not exist: ${resolvedDir}`
    };
  }

  const files: BundleAssetSize[] = [];
  for (const entry of readdirSync(resolvedDir).sort()) {
    const ext = extname(entry).toLowerCase();
    if (ext !== ".js" && ext !== ".css") continue;
    const st = statSync(join(resolvedDir, entry));
    if (!st.isFile()) continue;
    files.push({
      file: entry,
      bytes: st.size,
      kb: Math.round((st.size / 1000) * 100) / 100
    });
  }

  files.sort((a, b) => b.bytes - a.bytes);
  const oversized = files.filter((f) => f.bytes > maxBytes);

  if (files.length === 0) {
    return {
      ok: false,
      assetsDir: resolvedDir,
      maxBytes,
      files,
      oversized,
      reason: `No JS or CSS chunks found in ${resolvedDir}`
    };
  }

  return {
    ok: oversized.length === 0,
    assetsDir: resolvedDir,
    maxBytes,
    files,
    oversized,
    ...(oversized.length > 0
      ? {
          reason: `${oversized.length} chunk(s) exceeded ${(maxBytes / 1000).toFixed(0)} kB: ${oversized.map((o) => `${o.file} (${o.kb.toFixed(2)} kB)`).join(", ")}`
        }
      : {})
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const assetsDir =
    process.argv[2] ?? resolve(process.cwd(), "packages/visualizer/dist/assets");
  const report = checkBundleSizes(assetsDir);
  if (!report.ok) {
    console.error(`BUNDLE SIZE FAIL: ${report.reason}`);
    process.exit(1);
  }
  const largest = report.files[0]!;
  console.log(
    `BUNDLE SIZE PASS: ${report.files.length} chunks checked, largest is ${largest.file} (${largest.kb.toFixed(2)} kB < 500 kB).`
  );
}
