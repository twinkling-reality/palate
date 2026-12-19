import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseRenderedObservation,
  type DesignIR,
  type InteractiveStateProbe,
  type MobileViewportSnapshot,
  type MotionTelemetry,
  type RenderedObservation,
  type Standing,
  type TrajectoryContext
} from "@palate/ir";
import {
  computePerceptualField,
  computePerceptualVector,
  type CopySlotSample
} from "@palate/solver";
import { dissectWebSnapshot } from "./web.js";
import { redactText } from "./sanitize.js";

const CHROME_CANDIDATES = [
  process.env.PALATE_CHROME ?? "",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser"
].filter(Boolean);

export function findChromeBinary(): string | null {
  for (const candidate of CHROME_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchJson<T>(url: string, tries = 40): Promise<T> {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return (await res.json()) as T;
    } catch {
      // Chrome debugging port still starting up
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for Chrome DevTools endpoint at ${url}`);
}

class CdpSession {
  private id = 0;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  constructor(private readonly ws: WebSocket) {
    ws.onmessage = (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        id?: number;
        result?: unknown;
        error?: unknown;
      };
      if (msg.id && this.pending.has(msg.id)) {
        const entry = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(JSON.stringify(msg.error)));
        else entry.resolve(msg.result);
      }
    };
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = ++this.id;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore close errors
    }
  }
}

function connectCdp(wsUrl: string): Promise<CdpSession> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(new CdpSession(ws));
    ws.onerror = () => reject(new Error(`WebSocket failed connecting to ${wsUrl}`));
  });
}

/**
 * In-page DOM + accessibility + bounding box + computed style probe serialized via toString().
 */
const IN_PAGE_PROBE_SCRIPT = `(() => {
  const rgbToHex = (raw) => {
    if (!raw || raw === 'transparent') return null;
    const m = raw.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/i);
    if (!m) return null;
    if (m[4] !== undefined && parseFloat(m[4]) <= 0.02) return null;
    const h = (n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0');
    return '#' + h(m[1]) + h(m[2]) + h(m[3]);
  };
  const ROLE_BY_TAG = {
    A: (el) => (el.hasAttribute('href') ? 'link' : null),
    BUTTON: () => 'button',
    NAV: () => 'navigation',
    MAIN: () => 'main',
    ASIDE: () => 'complementary',
    HEADER: () => 'banner',
    FOOTER: () => 'contentinfo',
    DIALOG: () => 'dialog',
    H1: () => 'heading', H2: () => 'heading', H3: () => 'heading',
    H4: () => 'heading', H5: () => 'heading', H6: () => 'heading',
    UL: () => 'list', OL: () => 'list', LI: () => 'listitem',
    TABLE: () => 'table', TR: () => 'row', TH: () => 'columnheader', TD: () => 'cell',
    IMG: () => 'img', P: () => 'paragraph',
    INPUT: (el) => ({ checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button' }[el.type] || 'textbox'),
    TEXTAREA: () => 'textbox', SELECT: () => 'combobox', FORM: () => 'form'
  };
  const roleOf = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.split(' ')[0];
    const fn = ROLE_BY_TAG[el.tagName];
    return fn ? fn(el) : null;
  };
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const ownText = (el) => {
    let t = '';
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent;
    return clean(t);
  };
  const textExtent = (el) => {
    const r = document.createRange();
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !clean(n.textContent)) continue;
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) {
        if (q.width < 0.5) continue;
        x0 = Math.min(x0, q.left); y0 = Math.min(y0, q.top);
        x1 = Math.max(x1, q.right); y1 = Math.max(y1, q.bottom);
      }
    }
    return x1 > x0 ? { x: +x0.toFixed(1), y: +y0.toFixed(1), w: +(x1 - x0).toFixed(1), h: +(y1 - y0).toFixed(1) } : null;
  };
  const lineCount = (el) => {
    const r = document.createRange();
    const tops = new Set();
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !clean(n.textContent)) continue;
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.width > 0.5) tops.add(Math.round(q.top / 2));
    }
    return tops.size;
  };
  const effOpacity = (el) => {
    let o = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e);
      o *= parseFloat(cs.opacity);
      if (cs.visibility === 'hidden' || cs.visibility === 'collapse') return 0;
    }
    return Math.max(0, Math.min(1, o));
  };
  const hash = (s) => {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16);
  };

  const boxes = [];
  const copyLines = [];
  const probeTargets = [];
  const bgCounts = new Map();
  const fgCounts = new Map();
  const accentCounts = new Map();
  const fontCounts = new Map();
  const radiiSet = new Set();
  const durationsSet = new Set();
  const easingCurvesSet = new Set();
  const beziers = [];
  const headingSizes = {};
  const idMap = new Map();
  const seenKeys = new Map();
  let nextId = 1;

  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('script,style,template,noscript')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 0.5 && r.height < 0.5) continue;

    const rl = roleOf(el);
    const own = ownText(el);
    const bgHex = rgbToHex(cs.backgroundColor);
    const colorHex = rgbToHex(cs.color);
    const isMedia = el.tagName === 'IMG' || el.tagName === 'SVG' || el.tagName === 'CANVAS';
    const bordered = ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(cs['border' + side + 'Width']) > 0 && rgbToHex(cs['border' + side + 'Color']) !== null);
    const filled = bgHex !== null;
    const isPanel = (filled || bordered) && r.width > 40 && r.height > 24;
    if (!rl && !own && !isMedia && !isPanel) continue;

    if (bgHex) bgCounts.set(bgHex, (bgCounts.get(bgHex) || 0) + 1);
    if (colorHex && own) fgCounts.set(colorHex, (fgCounts.get(colorHex) || 0) + 1);
    if ((rl === 'button' || rl === 'link') && bgHex) accentCounts.set(bgHex, (accentCounts.get(bgHex) || 0) + 1);

    const fam = (cs.fontFamily.split(',')[0] || 'sans-serif').replace(/['"]/g, '').trim();
    if (fam) fontCounts.set(fam, (fontCounts.get(fam) || 0) + 1);
    const rad = Math.round(parseFloat(cs.borderTopLeftRadius) || 0);
    if (rad > 0) radiiSet.add(rad);

    const durMs = Math.round((parseFloat(cs.transitionDuration) || 0) * 1000);
    if (durMs > 0 && durMs < 4000) durationsSet.add(durMs);
    const animDurMs = Math.round((parseFloat(cs.animationDuration) || 0) * 1000);
    if (animDurMs > 0 && animDurMs < 4000) durationsSet.add(animDurMs);
    const ttf = (cs.transitionTimingFunction || '').trim();
    if (ttf && ttf !== 'ease' && durMs > 0) easingCurvesSet.add(ttf);
    else if (ttf && durMs > 0) easingCurvesSet.add(ttf);
    const bezMatch = ttf.match(/cubic-bezier\\(([^)]+)\\)/);
    if (bezMatch) {
      const nums = bezMatch[1].split(',').map((v) => parseFloat(v.trim()));
      if (nums.length === 4 && nums.every(Number.isFinite)) beziers.push(nums);
    }

    const headingLevel = /^H[1-6]$/.test(el.tagName) ? parseInt(el.tagName[1], 10) : null;
    const fsize = Math.round(parseFloat(cs.fontSize) || 14);
    if (headingLevel && !headingSizes['h' + headingLevel]) {
      headingSizes['h' + headingLevel] = fsize;
    }

    let anc = el.parentElement;
    while (anc && anc !== document.body && !idMap.has(anc)) anc = anc.parentElement;
    const boxId = nextId++;
    idMap.set(el, boxId);

    const baseKey = el.tagName.toLowerCase() + ':' + hash((own || el.getAttribute('aria-label') || '') + '|' + (el.id || ''));
    const count = (seenKeys.get(baseKey) || 0) + 1;
    seenKeys.set(baseKey, count);
    const key = baseKey + '#' + count;

    if ((rl === 'button' || rl === 'link' || el.tagName === 'BUTTON') && probeTargets.length < 6 && r.width >= 16 && r.height >= 16) {
      const idx = probeTargets.length;
      el.setAttribute('data-palate-probe', String(idx));
      const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/)[0] : '';
      probeTargets.push({ idx, boxKey: key, selector: el.tagName.toLowerCase() + (el.id ? '#' + el.id : cls) });
    }

    const zNum = parseInt(cs.zIndex, 10);
    const box = {
      id: boxId,
      key,
      parentId: anc && idMap.has(anc) ? idMap.get(anc) : null,
      tag: el.tagName.toLowerCase(),
      role: rl,
      headingLevel,
      name: clean(el.getAttribute('aria-label') || own || el.getAttribute('title') || '') || null,
      text: own ? own.slice(0, 160) : null,
      textLines: own ? lineCount(el) : null,
      rect: { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
      textExtent: own ? textExtent(el) : null,
      opacity: +effOpacity(el).toFixed(3),
      visibleShare: 1,
      position: cs.position,
      zIndex: Number.isFinite(zNum) ? zNum : null,
      bgHex,
      colorHex,
      filled,
      bordered,
      isMedia,
      font: {
        family: fam || 'sans-serif',
        sizePx: Math.max(1, parseFloat(cs.fontSize) || 14),
        weight: Math.max(100, Math.min(900, parseInt(cs.fontWeight, 10) || 400)),
        ...(Number.isFinite(parseFloat(cs.lineHeight)) && parseFloat(cs.lineHeight) > 0
          ? { lineHeightPx: +parseFloat(cs.lineHeight).toFixed(1) }
          : {})
      },
      radiusPx: Math.max(0, parseFloat(cs.borderTopLeftRadius) || 0),
      paddingPx: [
        Math.max(0, parseFloat(cs.paddingTop) || 0),
        Math.max(0, parseFloat(cs.paddingRight) || 0),
        Math.max(0, parseFloat(cs.paddingBottom) || 0),
        Math.max(0, parseFloat(cs.paddingLeft) || 0)
      ],
      focusable: el.tabIndex >= 0,
      expanded: el.getAttribute('aria-expanded'),
      selected: el.getAttribute('aria-selected') || el.getAttribute('aria-current') || el.getAttribute('aria-pressed'),
      controlsId: el.getAttribute('aria-controls'),
      domId: el.id || null,
      href: el.tagName === 'A' ? el.getAttribute('href') : null
    };
    boxes.push(box);

    if (own) {
      const slot = rl === 'button' || rl === 'link' ? 'control' : headingLevel ? 'heading' : 'body';
      copyLines.push({ slot, text: own.slice(0, 140), boxKey: key });
    }
  }

  const bodyCs = getComputedStyle(document.body);
  const htmlCs = getComputedStyle(document.documentElement);
  const pageBgHex = rgbToHex(bodyCs.backgroundColor) || rgbToHex(htmlCs.backgroundColor) || '#ffffff';
  const bodyInkHex = rgbToHex(bodyCs.color) || '#050505';

  const cssCustomProperties = {};
  let reducedMotionDeclared = false;
  const walkRules = (rules) => {
    if (!rules) return;
    for (const rule of rules) {
      if (rule.type === 4) {
        const cond = (rule.conditionText || (rule.media && rule.media.mediaText) || '').toLowerCase();
        if (cond.includes('prefers-reduced-motion')) reducedMotionDeclared = true;
        walkRules(rule.cssRules);
      } else if (rule.type === 1 && rule.style) {
        const sel = (rule.selectorText || '').trim();
        if (sel.includes(':root') || sel === 'html' || sel === 'body') {
          for (let i = 0; i < rule.style.length; i++) {
            const prop = rule.style[i];
            if (prop && prop.startsWith('--') && Object.keys(cssCustomProperties).length < 60) {
              const rawVal = rule.style.getPropertyValue(prop).trim();
              const resolved = htmlCs.getPropertyValue(prop).trim() || rawVal;
              if (resolved) cssCustomProperties[prop] = resolved.slice(0, 120);
            }
          }
        }
      }
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walkRules(sheet.cssRules);
    } catch {
      // Skip cross-origin stylesheets
    }
  }

  const liveAnims = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
  let initialMaxAnimDur = 0;
  let initialMaxSettle = 0;
  for (const anim of liveAnims) {
    try {
      const timing = anim.effect && typeof anim.effect.getTiming === 'function' ? anim.effect.getTiming() : null;
      const d = timing && typeof timing.duration === 'number' && Number.isFinite(timing.duration) ? timing.duration : 0;
      const delay = timing && typeof timing.delay === 'number' && Number.isFinite(timing.delay) ? Math.max(0, timing.delay) : 0;
      if (d > initialMaxAnimDur) initialMaxAnimDur = d;
      if (d + delay > initialMaxSettle) initialMaxSettle = d + delay;
      if (timing && typeof timing.easing === 'string' && timing.easing) easingCurvesSet.add(timing.easing);
    } catch {}
  }

  return {
    title: document.title || '',
    viewport: { widthPx: innerWidth, heightPx: innerHeight, dpr: devicePixelRatio || 1 },
    scroll: { x: scrollX, y: scrollY, docHeightPx: document.documentElement.scrollHeight },
    pageBackgroundHex: pageBgHex,
    bodyInkHex,
    bodyFontSizePx: Math.round(parseFloat(bodyCs.fontSize) || 15),
    headingSizes,
    boxes: boxes.slice(0, 400),
    copyLines: copyLines.slice(0, 120),
    topBackgrounds: [...bgCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k),
    topForegrounds: [...fgCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k),
    topAccents: [...accentCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k),
    topFonts: [...fontCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k),
    radiiPx: [...radiiSet].sort((a, b) => a - b).slice(0, 8),
    durationsMs: [...durationsSet].sort((a, b) => a - b).slice(0, 8),
    easingCurves: [...easingCurvesSet].slice(0, 8),
    initialAnimationStats: {
      count: liveAnims.length,
      maxDurationMs: Math.round(initialMaxAnimDur),
      maxSettleMs: Math.round(initialMaxSettle)
    },
    beziers: beziers.slice(0, 4),
    cssCustomProperties,
    reducedMotionDeclared,
    probeTargets
  };
})()`;

const MOBILE_VIEWPORT_PROBE_SCRIPT = `(() => {
  let minHit = Infinity;
  let boxCount = 0;
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('script,style,template,noscript')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 0.5 || r.height < 0.5) continue;
    boxCount++;
    const tag = el.tagName;
    const role = el.getAttribute('role');
    if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || role === 'button' || role === 'link') {
      minHit = Math.min(minHit, r.width, r.height);
    }
  }
  const docEl = document.documentElement;
  const overflow = Math.max(0, Math.round(Math.max(docEl.scrollWidth || 390, innerWidth) - 390));
  return {
    viewport: { widthPx: Math.min(innerWidth, 390), heightPx: Math.min(innerHeight, 844), dpr: devicePixelRatio || 1 },
    scroll: { x: scrollX, y: scrollY, docHeightPx: docEl.scrollHeight || innerHeight },
    horizontalOverflowPx: overflow,
    minHitTargetPx: Number.isFinite(minHit) ? +minHit.toFixed(1) : 24,
    boxCount
  };
})()`;

function buildControlStyleReadScript(idx: number): string {
  return `(() => {
    const el = document.querySelector('[data-palate-probe="${idx}"]');
    if (!el) return null;
    const rgbToHex = (raw) => {
      if (!raw || raw === 'transparent') return null;
      const m = raw.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/i);
      if (!m) return null;
      if (m[4] !== undefined && parseFloat(m[4]) <= 0.02) return null;
      const h = (n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0');
      return '#' + h(m[1]) + h(m[2]) + h(m[3]);
    };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      bgHex: rgbToHex(cs.backgroundColor),
      borderHex: parseFloat(cs.borderTopWidth) > 0 ? rgbToHex(cs.borderTopColor) : null,
      borderWidthPx: parseFloat(cs.borderTopWidth) || 0,
      outlineWidthPx: parseFloat(cs.outlineWidth) || 0,
      outlineStyle: cs.outlineStyle || 'none',
      outlineColorHex: cs.outlineStyle && cs.outlineStyle !== 'none' ? rgbToHex(cs.outlineColor) : null,
      boxShadow: cs.boxShadow && cs.boxShadow !== 'none' ? cs.boxShadow : '',
      rect: { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }
    };
  })()`;
}

interface ControlStateSnapshot {
  bgHex: string | null;
  borderHex: string | null;
  borderWidthPx: number;
  outlineWidthPx: number;
  outlineStyle: string;
  outlineColorHex: string | null;
  boxShadow: string;
  rect: { x: number; y: number; w: number; h: number };
}

interface RawProbeResult {
  title: string;
  viewport: { widthPx: number; heightPx: number; dpr: number };
  scroll: { x: number; y: number; docHeightPx: number };
  pageBackgroundHex: string;
  bodyInkHex: string;
  bodyFontSizePx: number;
  headingSizes: Record<string, number>;
  boxes: RenderedObservation["boxes"];
  copyLines: RenderedObservation["copyLines"];
  topBackgrounds: string[];
  topForegrounds: string[];
  topAccents: string[];
  topFonts: string[];
  radiiPx: number[];
  durationsMs: number[];
  easingCurves: string[];
  initialAnimationStats: { count: number; maxDurationMs: number; maxSettleMs: number };
  beziers: Array<[number, number, number, number]>;
  cssCustomProperties: Record<string, string>;
  reducedMotionDeclared: boolean;
  probeTargets: Array<{ idx: number; boxKey: string; selector: string }>;
}

export interface CaptureOptions {
  width?: number;
  height?: number;
  settleMs?: number;
  context?: Partial<TrajectoryContext>;
  screenshotPath?: string;
  colorScheme?: "light" | "dark";
  probeMobile?: boolean;
  probeInteractiveStates?: boolean;
}

async function waitForDevToolsPort(
  profileDir: string,
  proc: ReturnType<typeof spawn>,
  tries = 90
): Promise<number> {
  const portFile = join(profileDir, "DevToolsActivePort");
  for (let i = 0; i < tries; i++) {
    if (existsSync(portFile)) {
      const firstLine = readFileSync(portFile, "utf8").split(/\r?\n/)[0]?.trim();
      const parsed = Number(firstLine);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    if (proc.exitCode !== null) {
      throw new Error(`Headless Chrome exited early with code ${proc.exitCode}`);
    }
    await sleep(75);
  }
  throw new Error(`Timed out waiting for Chrome DevToolsActivePort in ${profileDir}`);
}

async function runChromeProbeOnce(
  chrome: string,
  target: { url?: string; html?: string },
  options: CaptureOptions = {}
): Promise<{
  probe: RawProbeResult;
  interactiveStates: InteractiveStateProbe[];
  motionTelemetry: MotionTelemetry;
  mobileSnapshot?: MobileViewportSnapshot;
  frameHash?: string;
}> {
  const profileDir = mkdtempSync(join(tmpdir(), "palate-cdp-"));
  const width = options.width ?? 1440;
  const height = options.height ?? 900;
  const settleMs = options.settleMs ?? 500;
  const probeInteractive = options.probeInteractiveStates !== false;
  const probeMobile = options.probeMobile !== false && width >= 640;

  const proc = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--disable-gpu",
      "--use-mock-keychain",
      "--password-store=basic",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "about:blank"
    ],
    { stdio: "ignore" }
  );

  let session: CdpSession | null = null;
  try {
    const port = await waitForDevToolsPort(profileDir, proc);
    await fetchJson(`http://127.0.0.1:${port}/json/version`);
    const targets = await fetchJson<Array<{ type: string; webSocketDebuggerUrl: string }>>(
      `http://127.0.0.1:${port}/json/list`
    );
    const pageTarget = targets.find((t) => t.type === "page");
    if (!pageTarget) {
      throw new Error("No page target available in headless Chrome.");
    }

    session = await connectCdp(pageTarget.webSocketDebuggerUrl);
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("DOM.enable");
    await session.send("CSS.enable");
    await session.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 640
    });
    await session.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: options.colorScheme ?? "light" },
        { name: "prefers-reduced-motion", value: "no-preference" }
      ]
    });

    if (target.url) {
      await session.send("Page.navigate", { url: target.url });
      for (let i = 0; i < 80; i++) {
        const ready = await session.send<{ result?: { value?: string } }>("Runtime.evaluate", {
          expression: "location.href !== 'about:blank' && document.readyState === 'complete' ? 'ready' : 'loading'",
          returnByValue: true
        });
        if (ready.result?.value === "ready") break;
        await sleep(80);
      }
    } else if (target.html) {
      const frameTree = await session.send<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
      await session.send("Page.setDocumentContent", {
        frameId: frameTree.frameTree.frame.id,
        html: target.html
      });
    } else {
      throw new Error("Either target.url or target.html must be supplied.");
    }

    await sleep(settleMs);

    const evalRes = await session.send<{
      result?: { value?: RawProbeResult };
      exceptionDetails?: unknown;
    }>("Runtime.evaluate", {
      expression: IN_PAGE_PROBE_SCRIPT,
      returnByValue: true
    });
    if (evalRes.exceptionDetails || !evalRes.result?.value) {
      throw new Error(`Probe evaluation failed: ${JSON.stringify(evalRes.exceptionDetails ?? {})}`);
    }
    const probe = evalRes.result.value;

    const interactiveStates: InteractiveStateProbe[] = [];
    const easingSet = new Set<string>(probe.easingCurves ?? []);
    let activeAnimationCount = probe.initialAnimationStats?.count ?? 0;
    let maxTransitionDurationMs = Math.max(
      0,
      probe.initialAnimationStats?.maxDurationMs ?? 0,
      ...(probe.durationsMs ?? [])
    );
    let motionSettleMs = Math.max(
      maxTransitionDurationMs,
      probe.initialAnimationStats?.maxSettleMs ?? 0
    );
    let transitionLayoutShiftPx = 0;

    if (probeInteractive && probe.probeTargets.length > 0) {
      try {
        const doc = await session.send<{ root: { nodeId: number } }>("DOM.getDocument", { depth: -1 });
        const rootNodeId = doc.root.nodeId;

        // Live runtime motion pass: inspect document.getAnimations() during forced :hover / :focus-visible
        for (const item of probe.probeTargets.slice(0, 4)) {
          const queried = await session.send<{ nodeId: number }>("DOM.querySelector", {
            nodeId: rootNodeId,
            selector: `[data-palate-probe="${item.idx}"]`
          });
          if (!queried.nodeId) continue;

          for (const pseudo of [["hover"], ["focus-visible", "focus"]] as const) {
            await session.send("CSS.forcePseudoState", {
              nodeId: queried.nodeId,
              forcedPseudoClasses: [...pseudo]
            });
            const animEval = await session.send<{
              result?: {
                value?: { count: number; maxDur: number; maxSettle: number; easings: string[] };
              };
            }>("Runtime.evaluate", {
              expression: `(() => {
                const anims = typeof document.getAnimations === 'function' ? document.getAnimations() : [];
                let maxDur = 0, maxSettle = 0;
                const easings = [];
                for (const a of anims) {
                  try {
                    const t = a.effect && typeof a.effect.getTiming === 'function' ? a.effect.getTiming() : null;
                    const d = t && typeof t.duration === 'number' && Number.isFinite(t.duration) ? t.duration : 0;
                    const del = t && typeof t.delay === 'number' && Number.isFinite(t.delay) ? Math.max(0, t.delay) : 0;
                    if (d > maxDur) maxDur = d;
                    if (d + del > maxSettle) maxSettle = d + del;
                    if (t && typeof t.easing === 'string' && t.easing) easings.push(t.easing);
                  } catch {}
                }
                return { count: anims.length, maxDur: Math.round(maxDur), maxSettle: Math.round(maxSettle), easings };
              })()`,
              returnByValue: true
            });
            const av = animEval.result?.value;
            if (av) {
              activeAnimationCount = Math.max(activeAnimationCount, av.count);
              maxTransitionDurationMs = Math.max(maxTransitionDurationMs, av.maxDur);
              motionSettleMs = Math.max(motionSettleMs, av.maxSettle);
              for (const e of av.easings) easingSet.add(e);
            }
          }
          await session.send("CSS.forcePseudoState", {
            nodeId: queried.nodeId,
            forcedPseudoClasses: []
          });
        }

        // Temporarily disable transitions during pseudo-state sampling so final hover/focus styles resolve immediately
        await session.send("Runtime.evaluate", {
          expression: `(() => {
            const st = document.createElement('style');
            st.id = '__palate_probe_instant';
            st.textContent = '[data-palate-probe], [data-palate-probe] * { transition: none !important; animation: none !important; }';
            document.head.appendChild(st);
          })()`,
          returnByValue: true
        });

        for (const item of probe.probeTargets) {
          const queried = await session.send<{ nodeId: number }>("DOM.querySelector", {
            nodeId: rootNodeId,
            selector: `[data-palate-probe="${item.idx}"]`
          });
          if (!queried.nodeId) continue;

          const restEval = await session.send<{ result?: { value?: ControlStateSnapshot | null } }>(
            "Runtime.evaluate",
            { expression: buildControlStyleReadScript(item.idx), returnByValue: true }
          );
          const rest = restEval.result?.value;
          if (!rest) continue;

          await session.send("CSS.forcePseudoState", {
            nodeId: queried.nodeId,
            forcedPseudoClasses: ["hover"]
          });
          const hoverEval = await session.send<{ result?: { value?: ControlStateSnapshot | null } }>(
            "Runtime.evaluate",
            { expression: buildControlStyleReadScript(item.idx), returnByValue: true }
          );
          const hovered = hoverEval.result?.value ?? rest;

          await session.send("CSS.forcePseudoState", {
            nodeId: queried.nodeId,
            forcedPseudoClasses: ["focus-visible", "focus"]
          });
          const focusEval = await session.send<{ result?: { value?: ControlStateSnapshot | null } }>(
            "Runtime.evaluate",
            { expression: buildControlStyleReadScript(item.idx), returnByValue: true }
          );
          const focused = focusEval.result?.value ?? rest;

          await session.send("CSS.forcePseudoState", {
            nodeId: queried.nodeId,
            forcedPseudoClasses: []
          });

          const hoverShift = Math.round(
            Math.max(
              Math.abs(hovered.rect.x - rest.rect.x),
              Math.abs(hovered.rect.y - rest.rect.y),
              Math.abs(hovered.rect.w - rest.rect.w),
              Math.abs(hovered.rect.h - rest.rect.h)
            ) * 10
          ) / 10;
          const focusShift = Math.round(
            Math.max(
              Math.abs(focused.rect.x - rest.rect.x),
              Math.abs(focused.rect.y - rest.rect.y),
              Math.abs(focused.rect.w - rest.rect.w),
              Math.abs(focused.rect.h - rest.rect.h)
            ) * 10
          ) / 10;

          transitionLayoutShiftPx = Math.max(transitionLayoutShiftPx, hoverShift, focusShift);

          const borderPopped =
            hovered.borderHex !== rest.borderHex ||
            Math.abs(hovered.borderWidthPx - rest.borderWidthPx) > 0.5;
          const shadowPopped = hovered.boxShadow !== rest.boxShadow && hovered.boxShadow.length > 0;
          const hoverUsesWashOnly = hoverShift <= 0.5 && !borderPopped && !shadowPopped;

          interactiveStates.push({
            boxKey: item.boxKey,
            selector: redactText(item.selector),
            restBgHex: rest.bgHex,
            hoverBgHex: hovered.bgHex,
            restBorderHex: rest.borderHex,
            hoverBorderHex: hovered.borderHex,
            focusOutlineWidthPx: focused.outlineWidthPx,
            focusOutlineStyle: focused.outlineStyle,
            focusOutlineColorHex: focused.outlineColorHex,
            hoverLayoutShiftPx: hoverShift,
            focusLayoutShiftPx: focusShift,
            hoverUsesWashOnly
          });
        }
      } catch {
        // Non-fatal if target DOM mutated mid-probe
      } finally {
        await session.send("Runtime.evaluate", {
          expression: `(() => {
            document.getElementById('__palate_probe_instant')?.remove();
            document.querySelectorAll('[data-palate-probe]').forEach((el) => el.removeAttribute('data-palate-probe'));
          })()`,
          returnByValue: true
        });
      }
    }

    const motionTelemetry: MotionTelemetry = {
      activeAnimationCount,
      maxTransitionDurationMs: Math.round(maxTransitionDurationMs),
      settleMs: Math.round(motionSettleMs),
      easingCurves: [...easingSet].slice(0, 8).map((c) => redactText(c)),
      transitionLayoutShiftPx: Math.round(transitionLayoutShiftPx * 10) / 10
    };

    let frameHash: string | undefined;
    if (options.screenshotPath) {
      const shot = await session.send<{ data: string }>("Page.captureScreenshot", { format: "png" });
      const buf = Buffer.from(shot.data, "base64");
      writeFileSync(options.screenshotPath, buf);
      frameHash = createHash("sha256").update(buf).digest("hex");
    }

    let mobileSnapshot: MobileViewportSnapshot | undefined;
    if (probeMobile) {
      await session.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 1,
        mobile: true
      });
      await sleep(80);
      const mobileEval = await session.send<{
        result?: { value?: MobileViewportSnapshot };
      }>("Runtime.evaluate", {
        expression: MOBILE_VIEWPORT_PROBE_SCRIPT,
        returnByValue: true
      });
      if (mobileEval.result?.value) {
        mobileSnapshot = mobileEval.result.value;
      }
    }

    return { probe, interactiveStates, motionTelemetry, mobileSnapshot, frameHash };
  } finally {
    if (session) {
      try {
        await session.send("Browser.close");
      } catch {
        // ignore close failure
      }
      session.close();
    }
    proc.kill("SIGKILL");
    await sleep(120);
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Ignore macOS Chrome helper flush race when cleaning temp profile dir
    }
  }
}

async function runChromeProbe(
  target: { url?: string; html?: string },
  options: CaptureOptions = {}
): Promise<{
  probe: RawProbeResult;
  interactiveStates: InteractiveStateProbe[];
  motionTelemetry: MotionTelemetry;
  mobileSnapshot?: MobileViewportSnapshot;
  frameHash?: string;
}> {
  const chrome = findChromeBinary();
  if (!chrome) {
    throw new Error(
      "Chrome/Chromium binary not found. Set PALATE_CHROME or install Google Chrome to run live browser probes."
    );
  }

  try {
    return await runChromeProbeOnce(chrome, target, options);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes("DevToolsActivePort") ||
      msg.includes("exited early") ||
      msg.includes("WebSocket failed")
    ) {
      await sleep(150);
      return runChromeProbeOnce(chrome, target, options);
    }
    throw err;
  }
}

export async function captureRenderedObservation(
  target: { url?: string; html?: string },
  options: CaptureOptions = {}
): Promise<RenderedObservation> {
  const { probe, interactiveStates, motionTelemetry, mobileSnapshot, frameHash } =
    await runChromeProbe(target, options);
  const now = new Date().toISOString();
  const idHash = createHash("sha256")
    .update(`${target.url ?? "html"}|${now}|${probe.boxes.length}`)
    .digest("hex")
    .slice(0, 12);

  const sanitizedCssVars: Record<string, string> = {};
  for (const [k, v] of Object.entries(probe.cssCustomProperties ?? {})) {
    sanitizedCssVars[k] = redactText(v);
  }

  const computedTokens = {
    groundHex: probe.pageBackgroundHex,
    surfaceHex: probe.topBackgrounds[0] ?? probe.pageBackgroundHex,
    inkHex: probe.bodyInkHex,
    accentHex: probe.topAccents[0] ?? probe.bodyInkHex,
    radiiPx: probe.radiiPx,
    fontFamilies: probe.topFonts,
    durationsMs: probe.durationsMs
  };

  const baseObs = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:${idHash}`,
    capturedAt: now,
    context: {
      productType: options.context?.productType ?? "web_app",
      platform: options.context?.platform ?? "web",
      surface: options.context?.surface ?? "primary",
      formFactor: options.context?.formFactor ?? ((options.width ?? 1440) < 640 ? "phone" : "laptop"),
      occasion: options.context?.occasion ?? "inspect",
      route: options.context?.route,
      medium: "web_dom"
    },
    medium: "web_dom",
    payload: {
      medium: "web_dom",
      viewport: probe.viewport,
      scroll: probe.scroll,
      pageBackgroundHex: probe.pageBackgroundHex,
      boxes: probe.boxes,
      computedTokens,
      copyLines: probe.copyLines,
      interactiveStates,
      cssCustomProperties: sanitizedCssVars,
      reducedMotionDeclared: probe.reducedMotionDeclared,
      mobileSnapshot,
      motionTelemetry
    },
    viewport: probe.viewport,
    scroll: probe.scroll,
    pageBackgroundHex: probe.pageBackgroundHex,
    boxes: probe.boxes,
    computedTokens,
    copyLines: probe.copyLines,
    interactiveStates,
    cssCustomProperties: sanitizedCssVars,
    reducedMotionDeclared: probe.reducedMotionDeclared,
    mobileSnapshot,
    motionTelemetry,
    localFrameHash: frameHash
  });

  const perceptualField = computePerceptualField(baseObs);
  const perceptualVector = computePerceptualVector(baseObs, perceptualField);

  return parseRenderedObservation({
    ...baseObs,
    perceptualField,
    perceptualVector,
    payload:
      baseObs.payload && baseObs.payload.medium === "web_dom"
        ? {
            ...baseObs.payload,
            perceptualField,
            perceptualVector
          }
        : baseObs.payload
  });
}

export interface DissectLiveUrlOptions extends CaptureOptions {
  name?: string;
  standing?: Standing;
}

/**
 * Dissects a live public URL using headless Chromium computed style measurement
 * across desktop (1440x900) and mobile (390x844) viewports, interactive pseudo-states,
 * CSS custom properties, and prefers-reduced-motion declarations.
 * Stores only official URL, measured tokens, geometry, and aggregate copy stats
 * (zero downloaded images, videos, fonts, or raw stylesheets).
 */
export async function dissectLiveUrl(
  url: string,
  options: DissectLiveUrlOptions = {}
): Promise<DesignIR> {
  const parsedUrl = new URL(url);
  const slug = parsedUrl.hostname.replace(/^www\./, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  const { probe, interactiveStates, motionTelemetry, mobileSnapshot } = await runChromeProbe(
    { url },
    options
  );
  const obsForMetrics = parseRenderedObservation({
    schemaVersion: "palate.observation/v1",
    id: `obs:${slug}`,
    capturedAt: new Date().toISOString(),
    context: {
      productType: "general",
      platform: "web",
      surface: "primary",
      formFactor: "laptop",
      occasion: "inspect",
      medium: "web_dom"
    },
    viewport: probe.viewport,
    scroll: probe.scroll,
    pageBackgroundHex: probe.pageBackgroundHex,
    boxes: probe.boxes,
    copyLines: probe.copyLines,
    interactiveStates,
    motionTelemetry
  });
  const perceptualField = computePerceptualField(obsForMetrics);
  const perceptualVector = computePerceptualVector(obsForMetrics, perceptualField);

  const primaryAccent =
    probe.topAccents.find((hex) => hex !== probe.pageBackgroundHex && hex !== probe.bodyInkHex) ??
    probe.topAccents[0] ??
    probe.bodyInkHex;
  const primarySans = probe.topFonts[0] ?? "Geist";
  const uiStrings: CopySlotSample[] = probe.copyLines
    .filter((c) => c.slot === "control" || c.slot === "heading" || c.slot === "body")
    .map((c) => ({ slot: c.slot as CopySlotSample["slot"], text: c.text }));

  const radiiByRole: Record<string, number> = {
    button: probe.radiiPx[0] ?? 8,
    panel: probe.radiiPx[probe.radiiPx.length - 1] ?? 12
  };

  const firstProbe = interactiveStates[0];
  const hoverStateNote = firstProbe
    ? firstProbe.hoverUsesWashOnly
      ? `wash hover (${firstProbe.restBgHex ?? "transparent"} -> ${firstProbe.hoverBgHex ?? "transparent"}, 0px shift)`
      : `border/layout shift hover (${firstProbe.hoverLayoutShiftPx}px shift)`
    : "subtle wash";
  const focusStateNote =
    firstProbe && firstProbe.focusOutlineWidthPx > 0
      ? `${firstProbe.focusOutlineWidthPx}px ${firstProbe.focusOutlineStyle} ${firstProbe.focusOutlineColorHex ?? "currentColor"}`
      : "2px visible ring";

  const supportedFormFactors =
    mobileSnapshot && mobileSnapshot.horizontalOverflowPx <= 2
      ? ["laptop", "monitor", "phone"]
      : ["laptop", "monitor"];

  return dissectWebSnapshot({
    id: `ir:${slug}`,
    sourceId: `src:${slug}`,
    name: options.name ?? (probe.title || parsedUrl.hostname),
    url,
    kind: "live_site",
    standing: options.standing ?? "taste",
    colors: {
      ground: probe.pageBackgroundHex,
      ink: probe.bodyInkHex,
      accent: primaryAccent,
      surface: probe.topBackgrounds.find((h) => h !== probe.pageBackgroundHex)
    },
    radiiByRole,
    families: {
      sans: { name: primarySans, fallbacks: ["-apple-system", "sans-serif"], classification: "neo_grotesque" },
      mono: { name: "ui-monospace", fallbacks: ["monospace"], classification: "technical_mono" }
    },
    typeSizes: {
      body: probe.bodyFontSizePx,
      h1: probe.headingSizes.h1 ?? 32,
      h2: probe.headingSizes.h2 ?? 22,
      h3: probe.headingSizes.h3 ?? 17
    },
    curves: probe.beziers[0] ? { primary: probe.beziers[0] } : undefined,
    durationsMs: probe.durationsMs[0]
      ? {
          micro: Math.max(80, Math.round(probe.durationsMs[0] * 0.7)),
          control: probe.durationsMs[0],
          panel: Math.round(probe.durationsMs[0] * 1.25),
          stage: Math.round(probe.durationsMs[0] * 1.8)
        }
      : undefined,
    components: {
      button: {
        role: "button",
        anatomyParts: ["container", "label"],
        heightPx: 32,
        paddingX: 12,
        paddingY: 8,
        radiusRole: "button",
        borderStyle: "hairline",
        states: {
          rest: "surface fill",
          hover: hoverStateNote,
          active: "scale 0.99",
          focus: focusStateNote,
          disabled: "opacity 0.4"
        },
        variants: ["primary", "quiet"],
        antiPatterns: ["drop_shadow"]
      }
    },
    codeTraits: {
      usesGradients: false,
      usesShadows: false,
      usesMiddleDots: probe.copyLines.some((c) => c.text.includes("\u00b7")),
      usesAllCaps: false,
      usesWidenedTracking: false,
      usesBackdropBlur: false,
      usesEmDashInUi: probe.copyLines.some((c) => c.text.includes("\u2014")),
      usesColoredSideStripes: false,
      usesSprings: false,
      usesEmojiInUi: false,
      honorsReducedMotion: probe.reducedMotionDeclared,
      usesPillControls: probe.radiiPx.some((r) => r >= 999),
      usesHairlineDividers: true,
      supportsDarkMode: false,
      blocksZoom: false,
      usesTabularNums: false,
      usesTextWrapBalance: false,
      usesOklchInCode: Object.values(probe.cssCustomProperties).some((v) => v.includes("oklch"))
    },
    facets: {
      time: { recordedAt: new Date().toISOString() },
      provenance: {
        sourceId: `src:${slug}`,
        kind: "live_site",
        ownership: "third_party",
        measurement: "rendered_dom",
        license: { spdx: "Proprietary-Reference-Only", redistribution: "restricted" },
        independenceGroup: `grp:src:${slug}`
      },
      occasion: {
        productType: "general",
        platform: "web",
        theme: probe.pageBackgroundHex.toLowerCase() < "#666666" ? "dark" : "light",
        moment: "rest",
        surface: "primary"
      },
      formFactor: {
        primary: "laptop",
        supported: supportedFormFactors
      }
    },
    perceptualField,
    perceptualVector,
    motionTelemetry,
    uiStrings
  });
}
