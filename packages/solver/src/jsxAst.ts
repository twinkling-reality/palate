export interface ClassLiteralSpan {
  /** Byte offset of the inner string content (immediately after opening quote/backtick). */
  start: number;
  /** Byte offset immediately before closing quote/backtick or `${`. */
  end: number;
  /** Raw inner class-list text inside [start, end). */
  raw: string;
  /** Enclosing JSX/HTML tag name if inside a tag, or helper name (e.g. "cva") for standalone helpers. */
  tagName: string | null;
  /** Whether the enclosing element/variant represents an interactive control (button, link, tab, etc.). */
  isInteractive: boolean;
  /** True when the literal is an object key inside `cn({ "hover:border-2": cond })`. */
  isObjectKey: boolean;
}

const INTERACTIVE_TAG_EXACT = new Set([
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "summary"
]);

const INTERACTIVE_NAME_RE =
  /(?:button|btn|link|tab|trigger|action|toggle|control|chip|pill|iconbutton)$/i;

const CLASS_HELPER_CALLS = new Set([
  "cn",
  "clsx",
  "cx",
  "twMerge",
  "classNames",
  "classnames",
  "cva",
  "tv"
]);

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$-]/.test(ch);
}

function skipJsWsAndComments(src: string, idx: number, end: number): number {
  let i = idx;
  while (i < end) {
    const ch = src[i]!;
    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i++;
      continue;
    }
    if (ch === "/" && i + 1 < end && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i + 2);
      i = nl === -1 || nl > end ? end : nl + 1;
      continue;
    }
    if (ch === "/" && i + 1 < end && src[i + 1] === "*") {
      const close = src.indexOf("*/", i + 2);
      i = close === -1 || close + 2 > end ? end : close + 2;
      continue;
    }
    if (ch === "<" && src.startsWith("<!--", i)) {
      const close = src.indexOf("-->", i + 4);
      i = close === -1 || close + 3 > end ? end : close + 3;
      continue;
    }
    break;
  }
  return i;
}

function scanQuotedString(src: string, quoteIdx: number, end: number): number {
  const quote = src[quoteIdx]!;
  let i = quoteIdx + 1;
  while (i < end) {
    const ch = src[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === quote) return i;
    i++;
  }
  return end;
}

function findBalancedEnd(
  src: string,
  openIdx: number,
  openChar: string,
  closeChar: string,
  end: number
): number {
  let depth = 1;
  let i = openIdx + 1;
  while (i < end) {
    i = skipJsWsAndComments(src, i, end);
    if (i >= end) return end;
    const ch = src[i]!;
    if (ch === '"' || ch === "'") {
      const closeQ = scanQuotedString(src, i, end);
      i = Math.min(end, closeQ + 1);
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(src, i, end);
      continue;
    }
    if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return end;
}

function skipTemplateLiteral(src: string, tickIdx: number, end: number): number {
  let i = tickIdx + 1;
  while (i < end) {
    const ch = src[i]!;
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "`") return i + 1;
    if (ch === "$" && i + 1 < end && src[i + 1] === "{") {
      const closeBrace = findBalancedEnd(src, i + 1, "{", "}", end);
      i = Math.min(end, closeBrace + 1);
      continue;
    }
    i++;
  }
  return end;
}

/**
 * Extracts every class-bearing string literal and template-literal quasi inside a JS/TSX
 * expression (supporting `cn(...)`, `clsx(...)`, `twMerge(...)`, `cva(...)`, ternaries,
 * logical `&&`, arrays, object keys `{ "hover:border-2": active }`, and template strings).
 */
function collectLiteralsInClassExpression(
  src: string,
  exprStart: number,
  exprEnd: number,
  tagName: string | null,
  isInteractive: boolean,
  out: ClassLiteralSpan[],
  insideVariantObject = false
): void {
  let i = skipJsWsAndComments(src, exprStart, exprEnd);
  while (i < exprEnd) {
    const ch = src[i]!;

    if (ch === '"' || ch === "'") {
      const closeQ = scanQuotedString(src, i, exprEnd);
      const afterQ = skipJsWsAndComments(src, closeQ + 1, exprEnd);
      const isObjectKey = afterQ < exprEnd && src[afterQ] === ":";
      // In `cva(..., { variants: { intent: { subtle: "..." } } })`, object keys are variant names, NOT classes!
      // In `cn({ "hover:border-2": active })`, object keys ARE class names and values are booleans!
      if (isObjectKey) {
        if (!insideVariantObject) {
          out.push({
            start: i + 1,
            end: closeQ,
            raw: src.slice(i + 1, closeQ),
            tagName,
            isInteractive,
            isObjectKey: true
          });
        }
      } else {
        out.push({
          start: i + 1,
          end: closeQ,
          raw: src.slice(i + 1, closeQ),
          tagName,
          isInteractive,
          isObjectKey: false
        });
      }
      i = skipJsWsAndComments(src, closeQ + 1, exprEnd);
      continue;
    }

    if (ch === "`") {
      let segStart = i + 1;
      let j = i + 1;
      while (j < exprEnd) {
        const tc = src[j]!;
        if (tc === "\\") {
          j += 2;
          continue;
        }
        if (tc === "`") {
          if (j > segStart) {
            out.push({
              start: segStart,
              end: j,
              raw: src.slice(segStart, j),
              tagName,
              isInteractive,
              isObjectKey: false
            });
          }
          j++;
          break;
        }
        if (tc === "$" && j + 1 < exprEnd && src[j + 1] === "{") {
          if (j > segStart) {
            out.push({
              start: segStart,
              end: j,
              raw: src.slice(segStart, j),
              tagName,
              isInteractive,
              isObjectKey: false
            });
          }
          const closeBrace = findBalancedEnd(src, j + 1, "{", "}", exprEnd);
          collectLiteralsInClassExpression(
            src,
            j + 2,
            closeBrace,
            tagName,
            isInteractive,
            out,
            false
          );
          j = Math.min(exprEnd, closeBrace + 1);
          segStart = j;
          continue;
        }
        j++;
      }
      i = skipJsWsAndComments(src, j, exprEnd);
      continue;
    }

    if (ch === "{") {
      const closeBrace = findBalancedEnd(src, i, "{", "}", exprEnd);
      collectLiteralsInClassExpression(
        src,
        i + 1,
        closeBrace,
        tagName,
        isInteractive,
        out,
        insideVariantObject
      );
      i = skipJsWsAndComments(src, closeBrace + 1, exprEnd);
      continue;
    }

    if (ch === "(") {
      const closeParen = findBalancedEnd(src, i, "(", ")", exprEnd);
      collectLiteralsInClassExpression(
        src,
        i + 1,
        closeParen,
        tagName,
        isInteractive,
        out,
        insideVariantObject
      );
      i = skipJsWsAndComments(src, closeParen + 1, exprEnd);
      continue;
    }

    if (ch === "[") {
      const closeBracket = findBalancedEnd(src, i, "[", "]", exprEnd);
      collectLiteralsInClassExpression(
        src,
        i + 1,
        closeBracket,
        tagName,
        isInteractive,
        out,
        insideVariantObject
      );
      i = skipJsWsAndComments(src, closeBracket + 1, exprEnd);
      continue;
    }

    i = skipJsWsAndComments(src, i + 1, exprEnd);
  }
}

function isTagInteractive(tagName: string, attrChunk: string): boolean {
  const lower = tagName.toLowerCase();
  if (INTERACTIVE_TAG_EXACT.has(lower)) return true;
  if (INTERACTIVE_NAME_RE.test(tagName)) return true;
  if (/\brole\s*=\s*["'](?:button|link|tab|menuitem|switch|checkbox)["']/i.test(attrChunk)) {
    return true;
  }
  if (/\bonClick\s*=/i.test(attrChunk)) return true;
  return false;
}

/**
 * Lossless lexical/AST extractor for class-bearing string and template literals across
 * HTML, JSX, TSX, Vue, and Svelte files. Skips comments (`//`, `/*`, `<!--`), imports,
 * and plain non-class strings while diving cleanly into `className={...}`, `cn(...)`,
 * `clsx(...)`, `twMerge(...)`, `cva(...)`, `tv(...)`, ternaries, and object maps.
 */
export function extractJsxClassLiterals(source: string): ClassLiteralSpan[] {
  const out: ClassLiteralSpan[] = [];
  const len = source.length;
  let i = 0;
  let lastAssignedIdent: string | null = null;

  while (i < len) {
    i = skipJsWsAndComments(source, i, len);
    if (i >= len) break;
    const ch = source[i]!;

    // Skip standalone strings/templates outside class expressions so plain JS strings are untouched
    if (ch === '"' || ch === "'") {
      const closeQ = scanQuotedString(source, i, len);
      i = Math.min(len, closeQ + 1);
      continue;
    }
    if (ch === "`") {
      i = skipTemplateLiteral(source, i, len);
      continue;
    }

    // Detect standalone `cva(...)` / `tv(...)` definitions (and remember variable name e.g. `const buttonVariants = cva(...)`)
    if (isIdentStart(ch)) {
      const idStart = i;
      i++;
      while (i < len && isIdentChar(source[i]!)) i++;
      const ident = source.slice(idStart, i);

      const afterId = skipJsWsAndComments(source, i, len);
      if (afterId < len && source[afterId] === "=" && source[afterId + 1] !== "=") {
        lastAssignedIdent = ident;
        i = afterId + 1;
        continue;
      }

      if ((ident === "cva" || ident === "tv") && afterId < len && source[afterId] === "(") {
        const closeParen = findBalancedEnd(source, afterId, "(", ")", len);
        const isInteractive =
          Boolean(lastAssignedIdent && INTERACTIVE_NAME_RE.test(lastAssignedIdent)) ||
          Boolean(lastAssignedIdent && /button|btn|link|tab|action/i.test(lastAssignedIdent));
        collectLiteralsInClassExpression(
          source,
          afterId + 1,
          closeParen,
          ident,
          isInteractive,
          out,
          true
        );
        i = Math.min(len, closeParen + 1);
        continue;
      }

      // Skip standalone helper calls only when explicitly named `cn`/`clsx`? Only if assigned to class-related identifier
      if (
        CLASS_HELPER_CALLS.has(ident) &&
        afterId < len &&
        source[afterId] === "(" &&
        lastAssignedIdent &&
        /class|style|variant|button|btn/i.test(lastAssignedIdent)
      ) {
        const closeParen = findBalancedEnd(source, afterId, "(", ")", len);
        const isInteractive = /button|btn|link|tab|action/i.test(lastAssignedIdent);
        collectLiteralsInClassExpression(
          source,
          afterId + 1,
          closeParen,
          ident,
          isInteractive,
          out,
          false
        );
        i = Math.min(len, closeParen + 1);
        continue;
      }

      continue;
    }

    // Parse JSX/HTML opening tags `<Tag ...>`
    if (ch === "<" && i + 1 < len && /[A-Za-z]/.test(source[i + 1]!)) {
      const tagStart = i + 1;
      let t = tagStart;
      while (t < len && /[A-Za-z0-9_.:-]/.test(source[t]!)) t++;
      const tagName = source.slice(tagStart, t);

      // Scan forward to matching unquoted/unbraced `>` of this opening tag
      let j = t;
      const attrClassSpans: Array<{ kind: "string" | "expr"; start: number; end: number }> = [];
      let foundClose = false;

      while (j < len) {
        j = skipJsWsAndComments(source, j, len);
        if (j >= len) break;
        const c = source[j]!;
        if (c === ">") {
          foundClose = true;
          j++;
          break;
        }
        if (c === "/" && j + 1 < len && source[j + 1] === ">") {
          foundClose = true;
          j += 2;
          break;
        }
        if (c === "{") {
          // Spread prop `{...props}`
          const closeBrace = findBalancedEnd(source, j, "{", "}", len);
          j = Math.min(len, closeBrace + 1);
          continue;
        }
        if (/[A-Za-z_:@v-]/.test(c)) {
          const aStart = j;
          while (j < len && /[A-Za-z0-9_.:@-]/.test(source[j]!)) j++;
          const attrName = source.slice(aStart, j);
          const afterAttr = skipJsWsAndComments(source, j, len);
          if (afterAttr < len && source[afterAttr] === "=") {
            const valStart = skipJsWsAndComments(source, afterAttr + 1, len);
            if (valStart < len) {
              const vc = source[valStart]!;
              if (vc === '"' || vc === "'") {
                const closeQ = scanQuotedString(source, valStart, len);
                if (attrName === "className" || attrName === "class" || attrName === ":class") {
                  attrClassSpans.push({
                    kind: attrName === ":class" ? "expr" : "string",
                    start: valStart + 1,
                    end: closeQ
                  });
                }
                j = Math.min(len, closeQ + 1);
                continue;
              }
              if (vc === "{") {
                const closeBrace = findBalancedEnd(source, valStart, "{", "}", len);
                if (attrName === "className" || attrName === "class") {
                  attrClassSpans.push({
                    kind: "expr",
                    start: valStart + 1,
                    end: closeBrace
                  });
                }
                j = Math.min(len, closeBrace + 1);
                continue;
              }
            }
          }
          j = afterAttr;
          continue;
        }
        // Not a valid JSX/HTML tag (e.g. TypeScript generic `<T extends Foo>`)
        break;
      }

      if (foundClose) {
        const attrChunk = source.slice(t, j);
        const interactive = isTagInteractive(tagName, attrChunk);
        for (const sp of attrClassSpans) {
          if (sp.kind === "string") {
            out.push({
              start: sp.start,
              end: sp.end,
              raw: source.slice(sp.start, sp.end),
              tagName,
              isInteractive: interactive,
              isObjectKey: false
            });
          } else {
            collectLiteralsInClassExpression(
              source,
              sp.start,
              sp.end,
              tagName,
              interactive,
              out,
              false
            );
          }
        }
        i = j;
        continue;
      }
    }

    i++;
  }

  return out;
}
