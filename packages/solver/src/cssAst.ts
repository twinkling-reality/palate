export interface TextSpanEdit {
  start: number;
  end: number;
  replacement: string;
}

export interface CssDeclarationNode {
  kind: "declaration";
  prop: string;
  value: string;
  important: boolean;
  start: number;
  end: number;
  propStart: number;
  propEnd: number;
  valueStart: number;
  valueEnd: number;
}

export interface CssRuleNode {
  kind: "rule";
  selectorText: string;
  selectors: string[];
  resolvedSelectors: string[];
  declarations: CssDeclarationNode[];
  children: CssNode[];
  start: number;
  end: number;
  blockStart: number;
  blockEnd: number;
}

export interface CssAtRuleNode {
  kind: "atrule";
  name: string;
  prelude: string;
  declarations: CssDeclarationNode[];
  children: CssNode[];
  start: number;
  end: number;
  blockStart: number | null;
  blockEnd: number | null;
}

export type CssNode = CssRuleNode | CssAtRuleNode;

export interface CssStylesheet {
  source: string;
  nodes: CssNode[];
}

export interface EmbeddedStyleBlock {
  contentStart: number;
  contentEnd: number;
  content: string;
}

/**
 * Applies non-overlapping source span edits in reverse offset order so all untouched
 * comments, indentation, and formatting stay byte-for-byte preserved.
 */
export function applySpanEdits(source: string, edits: readonly TextSpanEdit[]): string {
  if (edits.length === 0) return source;
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let result = source;
  let lastStart = Infinity;
  for (const edit of sorted) {
    if (edit.start < 0 || edit.end > source.length || edit.start > edit.end) continue;
    if (edit.end > lastStart) continue; // skip overlapping edit cleanly
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
    lastStart = edit.start;
  }
  return result;
}

function skipWsAndComments(src: string, idx: number, end: number): number {
  let i = idx;
  while (i < end) {
    const ch = src[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f") {
      i++;
      continue;
    }
    if (ch === "/" && i + 1 < end && src[i + 1] === "*") {
      const close = src.indexOf("*/", i + 2);
      i = close === -1 || close + 2 > end ? end : close + 2;
      continue;
    }
    break;
  }
  return i;
}

function stripCommentsPreserveLength(raw: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < raw.length) {
    const ch = raw[i]!;
    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < raw.length) {
        out += raw[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === "/" && raw[i + 1] === "*") {
      const close = raw.indexOf("*/", i + 2);
      const stop = close === -1 ? raw.length : close + 2;
      out += " ".repeat(stop - i);
      i = stop;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function splitTopLevelCommas(selectorText: string): string[] {
  const clean = stripCommentsPreserveLength(selectorText);
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (quote) {
      if (ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      parenDepth++;
    } else if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      const seg = clean.slice(start, i).trim();
      if (seg) parts.push(seg);
      start = i + 1;
    }
  }
  const tail = clean.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function resolveNestedSelectors(
  parentSelectors: readonly string[],
  localSelectors: readonly string[]
): string[] {
  if (parentSelectors.length === 0) return [...localSelectors];
  const resolved: string[] = [];
  for (const parent of parentSelectors) {
    for (const local of localSelectors) {
      if (local.includes("&")) {
        resolved.push(local.replace(/&/g, parent).replace(/\s+/g, " ").trim());
      } else {
        resolved.push(`${parent} ${local}`.replace(/\s+/g, " ").trim());
      }
    }
  }
  return resolved;
}

function findMatchingBrace(src: string, openIdx: number, end: number): number {
  let depth = 1;
  let i = openIdx + 1;
  let quote: string | null = null;

  while (i < end) {
    const ch = src[i]!;
    if (quote) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === "/" && i + 1 < end && src[i + 1] === "*") {
      const close = src.indexOf("*/", i + 2);
      i = close === -1 || close + 2 > end ? end : close + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return end;
}

function parseBlockBody(
  src: string,
  start: number,
  end: number,
  parentSelectors: readonly string[]
): { declarations: CssDeclarationNode[]; children: CssNode[] } {
  const declarations: CssDeclarationNode[] = [];
  const children: CssNode[] = [];

  let i = skipWsAndComments(src, start, end);
  while (i < end) {
    const stmtStart = i;
    const isAtRule = src[i] === "@";
    let parenDepth = 0;
    let bracketDepth = 0;
    let quote: string | null = null;
    let colonIdx = -1;
    let termChar: ";" | "{" | null = null;

    while (i < end) {
      const ch = src[i]!;
      if (quote) {
        if (ch === "\\") {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === "/" && i + 1 < end && src[i + 1] === "*") {
        const close = src.indexOf("*/", i + 2);
        i = close === -1 || close + 2 > end ? end : close + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        i++;
        continue;
      }
      if (ch === "(") parenDepth++;
      else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === "[") bracketDepth++;
      else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
      else if (parenDepth === 0 && bracketDepth === 0) {
        if (ch === ":" && colonIdx === -1 && !isAtRule) {
          colonIdx = i;
        } else if (ch === ";") {
          termChar = ";";
          break;
        } else if (ch === "{") {
          termChar = "{";
          break;
        }
      }
      i++;
    }

    if (isAtRule) {
      const headerRaw = stripCommentsPreserveLength(src.slice(stmtStart, i)).trim();
      const match = /^@([a-zA-Z0-9_-]+)([\s\S]*)$/.exec(headerRaw);
      const name = (match?.[1] ?? "").toLowerCase();
      const prelude = (match?.[2] ?? "").trim();

      if (termChar === "{") {
        const blockStart = i;
        const blockEnd = findMatchingBrace(src, blockStart, end);
        const body = parseBlockBody(
          src,
          blockStart + 1,
          blockEnd,
          name === "keyframes" ? [] : parentSelectors
        );
        children.push({
          kind: "atrule",
          name,
          prelude,
          declarations: body.declarations,
          children: body.children,
          start: stmtStart,
          end: Math.min(end, blockEnd + 1),
          blockStart,
          blockEnd
        });
        i = skipWsAndComments(src, Math.min(end, blockEnd + 1), end);
      } else {
        const stmtEnd = termChar === ";" ? i + 1 : i;
        children.push({
          kind: "atrule",
          name,
          prelude,
          declarations: [],
          children: [],
          start: stmtStart,
          end: stmtEnd,
          blockStart: null,
          blockEnd: null
        });
        i = skipWsAndComments(src, stmtEnd, end);
      }
      continue;
    }

    if (termChar === "{") {
      const selectorText = src.slice(stmtStart, i).trim();
      const selectors = splitTopLevelCommas(selectorText);
      const resolvedSelectors = resolveNestedSelectors(parentSelectors, selectors);
      const blockStart = i;
      const blockEnd = findMatchingBrace(src, blockStart, end);
      const body = parseBlockBody(src, blockStart + 1, blockEnd, resolvedSelectors);
      children.push({
        kind: "rule",
        selectorText,
        selectors,
        resolvedSelectors,
        declarations: body.declarations,
        children: body.children,
        start: stmtStart,
        end: Math.min(end, blockEnd + 1),
        blockStart,
        blockEnd
      });
      i = skipWsAndComments(src, Math.min(end, blockEnd + 1), end);
      continue;
    }

    // Declaration (terminated by `;` or end of block)
    const declEnd = termChar === ";" ? i + 1 : i;
    if (colonIdx !== -1 && colonIdx > stmtStart) {
      const rawProp = src.slice(stmtStart, colonIdx);
      const propClean = stripCommentsPreserveLength(rawProp).trim();
      const propLeadingWs = rawProp.length - rawProp.trimStart().length;
      const propStart = stmtStart + propLeadingWs;
      const propEnd = propStart + propClean.length;

      const rawValSlice = src.slice(colonIdx + 1, i);
      const valCleanFull = stripCommentsPreserveLength(rawValSlice);
      const leadingValWs = valCleanFull.length - valCleanFull.trimStart().length;
      const trimmedVal = valCleanFull.trim();
      const important = /!important\s*$/i.test(trimmedVal);
      const value = trimmedVal.replace(/\s*!important\s*$/i, "").trim();
      const valueStart = colonIdx + 1 + leadingValWs;
      const valueEnd = valueStart + trimmedVal.length;

      if (propClean.length > 0 && value.length > 0) {
        declarations.push({
          kind: "declaration",
          prop: propClean.startsWith("--") ? propClean : propClean.toLowerCase(),
          value,
          important,
          start: stmtStart,
          end: declEnd,
          propStart,
          propEnd,
          valueStart,
          valueEnd
        });
      }
    }
    i = skipWsAndComments(src, declEnd, end);
  }

  return { declarations, children };
}

/**
 * Lossless CSS AST parser supporting comments, strings, nested `@media`/`@layer`/`@supports`,
 * CSS Nesting (`&:hover`, `& button`), and exact byte spans on every rule and declaration.
 */
export function parseCssAst(source: string): CssStylesheet {
  const { children } = parseBlockBody(source, 0, source.length, []);
  return { source, nodes: children };
}

/**
 * Flattens all `CssRuleNode` descendants in document order (entering `@media`, `@layer`, and nested rules).
 */
export function walkCssRules(nodes: readonly CssNode[]): CssRuleNode[] {
  const out: CssRuleNode[] = [];
  const visit = (list: readonly CssNode[]) => {
    for (const node of list) {
      if (node.kind === "rule") {
        out.push(node);
      }
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return out;
}

/**
 * Checks whether an `@media` rule in the stylesheet already declares `prefers-reduced-motion`.
 */
export function hasReducedMotionAtRule(nodes: readonly CssNode[]): boolean {
  for (const node of nodes) {
    if (node.kind === "atrule" && node.name === "media" && /prefers-reduced-motion/i.test(node.prelude)) {
      return true;
    }
    if (node.children.length > 0 && hasReducedMotionAtRule(node.children)) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts exact byte spans of all `<style>...</style>` blocks inside HTML, Vue, or Svelte documents.
 */
export function extractEmbeddedStyleBlocks(source: string): EmbeddedStyleBlock[] {
  const blocks: EmbeddedStyleBlock[] = [];
  const re = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const full = m[0];
    const openEnd = full.indexOf(">") + 1;
    const contentStart = m.index + openEnd;
    const content = m[1] ?? "";
    blocks.push({
      contentStart,
      contentEnd: contentStart + content.length,
      content
    });
  }
  return blocks;
}

/**
 * Traces CSS custom properties used in `color: var(--x)` transitively across all parsed
 * stylesheets (e.g. `color: var(--fg)` -> `--fg: var(--muted-raw)` -> `--muted-raw: #b8b8b8`)
 * so any root foreground custom property is discovered regardless of naming convention.
 */
export function collectTransitiveColorCustomProperties(
  stylesheets: readonly CssStylesheet[]
): Set<string> {
  const directColorVars = new Set<string>();
  const varDependencies = new Map<string, Set<string>>();
  const varCallRe = /var\(\s*(--[a-zA-Z0-9_-]+)/g;

  for (const sheet of stylesheets) {
    for (const rule of walkCssRules(sheet.nodes)) {
      for (const decl of rule.declarations) {
        if (decl.prop === "color") {
          varCallRe.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = varCallRe.exec(decl.value)) !== null) {
            if (m[1]) directColorVars.add(m[1].toLowerCase());
          }
        } else if (decl.prop.startsWith("--")) {
          const name = decl.prop.toLowerCase();
          varCallRe.lastIndex = 0;
          let m: RegExpExecArray | null;
          while ((m = varCallRe.exec(decl.value)) !== null) {
            if (!m[1]) continue;
            let set = varDependencies.get(name);
            if (!set) {
              set = new Set<string>();
              varDependencies.set(name, set);
            }
            set.add(m[1].toLowerCase());
          }
        }
      }
    }
  }

  // BFS transitive closure over var(--a) -> var(--b) chains
  const resolved = new Set<string>(directColorVars);
  const queue = [...directColorVars];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const deps = varDependencies.get(cur);
    if (!deps) continue;
    for (const dep of deps) {
      if (!resolved.has(dep)) {
        resolved.add(dep);
        queue.push(dep);
      }
    }
  }

  return resolved;
}
