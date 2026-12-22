import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const NON_DB_FROM_RECEIVERS = new Set([
  "Array",
  "Buffer",
  "Uint8Array",
  "Int8Array",
  "Uint16Array",
  "Uint32Array",
  "Int16Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "Set",
  "Object",
  "Map",
  "storage",
]);

const CONSTRAINT_KEYWORDS_RE =
  /^(primary\s+key|unique|check|foreign\s+key|constraint|exclude)\b/i;

export interface SelectColumnError {
  file: string;
  line: number;
  message: string;
}

export interface DynamicSelectRef {
  file: string;
  line: number;
  table: string;
  expr: string;
}

export interface ScanResult {
  errors: SelectColumnError[];
  checkedSelectCount: number;
  dynamicSelects: DynamicSelectRef[];
}

function unquoteIdent(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/""/g, '"').toLowerCase();
  }
  return trimmed.toLowerCase();
}

function stripSchemaPrefix(tableRaw: string): string {
  const cleaned = tableRaw.trim();
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx !== -1) {
    return unquoteIdent(cleaned.slice(dotIdx + 1));
  }
  return unquoteIdent(cleaned);
}

/**
 * Strips SQL comments (-- and /* *\/) and dollar-quoted bodies ($$...$$, $tag$...$tag$)
 * while preserving single-quoted strings and double-quoted identifiers.
 */
function stripSqlNoise(sql: string): string {
  let out = "";
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    // Single-line comment
    if (ch === "-" && next === "-") {
      while (i < len && sql[i] !== "\n") i++;
      continue;
    }

    // Block comment
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < len && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
      i += 2;
      out += " ";
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      out += ch;
      i++;
      while (i < len) {
        out += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      out += ch;
      i++;
      while (i < len) {
        out += sql[i];
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Dollar-quoted block (e.g., PL/pgSQL function bodies)
    if (ch === "$") {
      const tagMatch = /^\$[a-zA-Z0-9_]*\$/.exec(sql.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const endIdx = sql.indexOf(tag, i + tag.length);
        if (endIdx !== -1) {
          out += "''";
          i = endIdx + tag.length;
          continue;
        }
      }
    }

    out += ch;
    i++;
  }

  return out;
}

/**
 * Splits text by top-level commas, respecting parentheses and quoted strings.
 */
function splitTopLevelCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (ch === "'") {
      i++;
      while (i < input.length) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === '"') {
      i++;
      while (i < input.length) {
        if (input[i] === '"') {
          if (input[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
    i++;
  }

  parts.push(input.slice(start));
  return parts;
}

function findMatchingParen(input: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;

  while (i < input.length) {
    const ch = input[i]!;

    if (ch === "'") {
      i++;
      while (i < input.length) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === '"') {
      i++;
      while (i < input.length) {
        if (input[i] === '"') {
          if (input[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }

  return -1;
}

function splitSqlStatements(sql: string): string[] {
  const stmts: string[] = [];
  let start = 0;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i]!;
    if (ch === "'") {
      i++;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === '"') {
      i++;
      while (i < sql.length) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === ";") {
      stmts.push(sql.slice(start, i));
      start = i + 1;
    }
    i++;
  }

  if (start < sql.length) {
    stmts.push(sql.slice(start));
  }
  return stmts;
}

export function buildSchemaFromMigrations(
  migrationsDir: string,
): Map<string, Set<string>> {
  const files = readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();

  const schema = new Map<string, Set<string>>();

  for (const file of files) {
    const raw = readFileSync(path.join(migrationsDir, file), "utf8");
    const cleaned = stripSqlNoise(raw);
    const statements = splitSqlStatements(cleaned);

    for (const stmt of statements) {
      const trimmed = stmt.trim();
      if (!trimmed) continue;

      // CREATE TABLE
      const createMatch =
        /^create\s+(?:(temp|temporary|unlogged)\s+)?table\s+(?:if\s+not\s+exists\s+)?((?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)(?:\.(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*))?)\s*\(/i.exec(
          trimmed,
        );
      if (createMatch) {
        const modifier = createMatch[1]?.toLowerCase();
        if (modifier === "temp" || modifier === "temporary") continue;

        const tableName = stripSchemaPrefix(createMatch[2]!);
        const openIdx = createMatch[0].length - 1;
        const closeIdx = findMatchingParen(trimmed, openIdx);
        if (closeIdx === -1) continue;

        const body = trimmed.slice(openIdx + 1, closeIdx);
        const cols = schema.get(tableName) ?? new Set<string>();

        for (const rawItem of splitTopLevelCommas(body)) {
          const item = rawItem.trim();
          if (!item) continue;
          if (CONSTRAINT_KEYWORDS_RE.test(item)) continue;

          const colMatch = /^(?:"([^"]+)"|([a-zA-Z_][a-zA-Z0-9_]*))\b/.exec(
            item,
          );
          if (colMatch) {
            const colName = (colMatch[1] ?? colMatch[2]!).toLowerCase();
            cols.add(colName);
          }
        }

        schema.set(tableName, cols);
        continue;
      }

      // ALTER TABLE
      const alterMatch =
        /^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?((?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*)(?:\.(?:"[^"]+"|[a-zA-Z_][a-zA-Z0-9_]*))?)\s+([\s\S]+)$/i.exec(
          trimmed,
        );
      if (alterMatch) {
        const tableName = stripSchemaPrefix(alterMatch[1]!);
        const actionsRaw = alterMatch[2]!;
        const cols = schema.get(tableName) ?? new Set<string>();

        for (const rawAction of splitTopLevelCommas(actionsRaw)) {
          const action = rawAction.trim();
          if (!action) continue;

          if (
            /^(?:add|drop)\s+(?:constraint|primary\s+key|unique|check|foreign\s+key|exclude)\b/i.test(
              action,
            )
          ) {
            continue;
          }

          const addMatch =
            /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|([a-zA-Z_][a-zA-Z0-9_]*))\b/i.exec(
              action,
            );
          if (addMatch) {
            const colName = (addMatch[1] ?? addMatch[2]!).toLowerCase();
            cols.add(colName);
            schema.set(tableName, cols);
            continue;
          }

          const dropMatch =
            /^drop\s+(?:column\s+)?(?:if\s+exists\s+)?(?:"([^"]+)"|([a-zA-Z_][a-zA-Z0-9_]*))\b/i.exec(
              action,
            );
          if (dropMatch) {
            const colName = (dropMatch[1] ?? dropMatch[2]!).toLowerCase();
            cols.delete(colName);
            continue;
          }

          const renameMatch =
            /^rename\s+(?:column\s+)?(?:"([^"]+)"|([a-zA-Z_][a-zA-Z0-9_]*))\s+to\s+(?:"([^"]+)"|([a-zA-Z_][a-zA-Z0-9_]*))\b/i.exec(
              action,
            );
          if (renameMatch) {
            const oldCol = (renameMatch[1] ?? renameMatch[2]!).toLowerCase();
            const newCol = (renameMatch[3] ?? renameMatch[4]!).toLowerCase();
            cols.delete(oldCol);
            cols.add(newCol);
          }
        }
      }
    }
  }

  return schema;
}

/** Migratsiyalardagi tashqi kalitlar: "jadval>jadval". PostgREST faqat shular bo'yicha join qiladi. */
export function buildForeignKeysFromMigrations(
  migrationsDir: string,
): Set<string> {
  const fks = new Set<string>();
  const files = readdirSync(migrationsDir)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort();
  for (const file of files) {
    const cleaned = stripSqlNoise(
      readFileSync(path.join(migrationsDir, file), "utf8"),
    );
    for (const stmt of splitSqlStatements(cleaned)) {
      const owner =
        /^\s*(?:create\s+table|alter\s+table)\s+(?:if\s+(?:not\s+)?exists\s+)?(?:only\s+)?([a-zA-Z0-9_."]+)/i.exec(
          stmt,
        );
      if (!owner) continue;
      for (const ref of stmt.matchAll(/\breferences\s+([a-zA-Z0-9_."]+)/gi)) {
        fks.add(`${stripSchemaPrefix(owner[1]!)}>${stripSchemaPrefix(ref[1]!)}`);
      }
    }
  }
  return fks;
}

const FOREIGN_KEYS = buildForeignKeysFromMigrations(
  path.join(process.cwd(), "supabase", "migrations"),
);

interface JsCallArg {
  isStaticString: boolean;
  value: string;
  rawExpr: string;
}

function readJsStringLiteral(
  source: string,
  startIdx: number,
): { value: string; endIdx: number; isStatic: boolean } | null {
  const quote = source[startIdx];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;

  let i = startIdx + 1;
  let value = "";
  let isStatic = true;

  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\") {
      const next = source[i + 1] ?? "";
      value += next;
      i += 2;
      continue;
    }
    if (quote === "`" && ch === "$" && source[i + 1] === "{") {
      isStatic = false;
      i += 2;
      let braceDepth = 1;
      while (i < source.length && braceDepth > 0) {
        if (source[i] === "{") braceDepth++;
        else if (source[i] === "}") braceDepth--;
        i++;
      }
      continue;
    }
    if (ch === quote) {
      return { value, endIdx: i + 1, isStatic };
    }
    value += ch;
    i++;
  }

  return null;
}

function findJsCallCloseParen(source: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;

  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/"))
        i++;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const str = readJsStringLiteral(source, i);
      if (str) {
        i = str.endIdx;
        continue;
      }
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }

  return -1;
}

function parseFirstCallArg(
  source: string,
  openParenIdx: number,
  closeParenIdx: number,
): JsCallArg | null {
  let i = openParenIdx + 1;
  while (i < closeParenIdx && /\s/.test(source[i]!)) i++;

  // Skip comments before first argument
  while (i < closeParenIdx) {
    if (source[i] === "/" && source[i + 1] === "/") {
      while (i < closeParenIdx && source[i] !== "\n") i++;
      while (i < closeParenIdx && /\s/.test(source[i]!)) i++;
      continue;
    }
    if (source[i] === "/" && source[i + 1] === "*") {
      i += 2;
      while (
        i < closeParenIdx &&
        !(source[i] === "*" && source[i + 1] === "/")
      ) {
        i++;
      }
      i += 2;
      while (i < closeParenIdx && /\s/.test(source[i]!)) i++;
      continue;
    }
    break;
  }

  if (i >= closeParenIdx) return null; // 0-arg call

  const str = readJsStringLiteral(source, i);
  if (str) {
    let j = str.endIdx;
    while (j < closeParenIdx && /\s/.test(source[j]!)) j++;
    // Make sure string literal is not part of a larger expression like "a" + b
    if (j === closeParenIdx || source[j] === ",") {
      return {
        isStaticString: str.isStatic,
        value: str.value,
        rawExpr: source.slice(i, j).trim(),
      };
    }
  }

  // Non-literal expression
  const inner = source.slice(i, closeParenIdx);
  let commaIdx = -1;
  let depth = 0;
  for (let k = 0; k < inner.length; k++) {
    const ch = inner[k]!;
    if (ch === "'" || ch === '"' || ch === "`") {
      const s = readJsStringLiteral(inner, k);
      if (s) {
        k = s.endIdx - 1;
        continue;
      }
    }
    if (ch === "(" || ch === "{" || ch === "[") depth++;
    else if (ch === ")" || ch === "}" || ch === "]") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      commaIdx = k;
      break;
    }
  }

  const rawExpr = (commaIdx === -1 ? inner : inner.slice(0, commaIdx)).trim();
  return { isStaticString: false, value: "", rawExpr };
}

/**
 * Replaces JS/TS comments and string literal bodies with spaces (preserving newlines)
 * so regex searches for `.from(` and `.select(` only match real code positions.
 */
function maskJsCommentsAndStrings(source: string): string {
  const chars = source.split("");
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i]!;
    const next = source[i + 1];

    if (ch === "/" && next === "/") {
      chars[i] = " ";
      chars[i + 1] = " ";
      i += 2;
      while (i < len && source[i] !== "\n") {
        chars[i] = " ";
        i++;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      chars[i] = " ";
      chars[i + 1] = " ";
      i += 2;
      while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] !== "\n") chars[i] = " ";
        i++;
      }
      if (i < len) {
        chars[i] = " ";
        chars[i + 1] = " ";
        i += 2;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      const str = readJsStringLiteral(source, i);
      if (str) {
        for (let k = i; k < str.endIdx; k++) {
          if (source[k] !== "\n") chars[k] = " ";
        }
        i = str.endIdx;
        continue;
      }
    }

    i++;
  }

  return chars.join("");
}

function getLineNumber(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (source[i] === "\n") line++;
  }
  return line;
}

function isNonDbFromReceiver(masked: string, dotIndex: number): boolean {
  const before = masked.slice(Math.max(0, dotIndex - 40), dotIndex);
  const match = /([a-zA-Z0-9_$]+)\s*$/.exec(before);
  if (!match) return false;
  return NON_DB_FROM_RECEIVERS.has(match[1]!);
}

function validateSelectExpression(
  expr: string,
  tableName: string,
  schema: Map<string, Set<string>>,
  file: string,
  line: number,
  errors: SelectColumnError[],
): void {
  const tableCols = schema.get(tableName);
  if (!tableCols) {
    errors.push({
      file,
      line,
      message: `unknown table "${tableName}"`,
    });
    return;
  }

  for (const rawItem of splitTopLevelCommas(expr)) {
    const item = rawItem.replace(/\s+/g, " ").trim();
    if (!item || item === "*") continue;

    // Nested relation join: e.g. products(name), orders!inner(id), buyer:customers(name, phone)
    const openIdx = item.indexOf("(");
    if (openIdx !== -1) {
      const closeIdx = findMatchingParen(item, openIdx);
      if (closeIdx === -1) {
        errors.push({
          file,
          line,
          message: `malformed select relation "${item}" on table "${tableName}"`,
        });
        continue;
      }

      let relSpec = item.slice(0, openIdx).trim();
      const innerExpr = item.slice(openIdx + 1, closeIdx).trim();

      // Strip alias: `alias:table!hint` -> `table!hint`
      const colonIdx = relSpec.indexOf(":");
      if (colonIdx !== -1 && relSpec[colonIdx + 1] !== ":") {
        relSpec = relSpec.slice(colonIdx + 1).trim();
      }
      // Strip PostgREST modifier/hint: `orders!inner` -> `orders`
      const bangIdx = relSpec.indexOf("!");
      if (bangIdx !== -1) {
        relSpec = relSpec.slice(0, bangIdx).trim();
      }

      const relTable = relSpec.toLowerCase();
      if (!schema.has(relTable)) {
        errors.push({
          file,
          line,
          message: `unknown joined table "${relTable}" (from "${tableName}")`,
        });
        continue;
      }

      if (
        !FOREIGN_KEYS.has(`${tableName}>${relTable}`) &&
        !FOREIGN_KEYS.has(`${relTable}>${tableName}`)
      ) {
        errors.push({
          file,
          line,
          message: `no foreign key between "${tableName}" and "${relTable}"`,
        });
      }

      validateSelectExpression(innerExpr, relTable, schema, file, line, errors);
      continue;
    }

    // Scalar column: strip optional alias (`alias:col`), JSON operator (`col->k`), cast (`col::text`)
    let colSpec = item;
    const singleColonMatch = /^[^:]+:([^:].*)$/.exec(colSpec);
    if (singleColonMatch) {
      colSpec = singleColonMatch[1]!.trim();
    }
    const jsonIdx = colSpec.indexOf("->");
    if (jsonIdx !== -1) {
      colSpec = colSpec.slice(0, jsonIdx).trim();
    }
    const castIdx = colSpec.indexOf("::");
    if (castIdx !== -1) {
      colSpec = colSpec.slice(0, castIdx).trim();
    }
    if (!colSpec || colSpec === "*") continue;

    const colName = colSpec.toLowerCase();
    if (!tableCols.has(colName)) {
      errors.push({
        file,
        line,
        message: `unknown column "${tableName}.${colName}"`,
      });
    }
  }
}

export function validateSourceDbSelects(
  source: string,
  file: string,
  schema: Map<string, Set<string>>,
): ScanResult {
  const masked = maskJsCommentsAndStrings(source);
  const errors: SelectColumnError[] = [];
  const dynamicSelects: DynamicSelectRef[] = [];
  let checkedSelectCount = 0;

  interface FromCall {
    start: number;
    closeParen: number;
    line: number;
    tableName: string | null;
  }

  const fromCalls: FromCall[] = [];
  const fromRe = /\.\s*from\s*\(/g;
  let match: RegExpExecArray | null;

  while ((match = fromRe.exec(masked)) !== null) {
    const dotIdx = match.index;
    if (isNonDbFromReceiver(masked, dotIdx)) continue;

    const openParen = dotIdx + match[0].length - 1;
    const closeParen = findJsCallCloseParen(source, openParen);
    if (closeParen === -1) continue;

    const line = getLineNumber(source, dotIdx);
    const arg = parseFirstCallArg(source, openParen, closeParen);
    if (!arg) continue;

    if (arg.isStaticString) {
      const tableName = arg.value.trim().toLowerCase();
      if (!schema.has(tableName)) {
        errors.push({
          file,
          line,
          message: `unknown table "${tableName}"`,
        });
      }
      fromCalls.push({ start: dotIdx, closeParen, line, tableName });
    } else {
      fromCalls.push({ start: dotIdx, closeParen, line, tableName: null });
    }
  }

  // Strictly bind each .select(...) to its nearest preceding .from(...) without crossing the next .from(...)
  for (let i = 0; i < fromCalls.length; i++) {
    const current = fromCalls[i]!;
    if (!current.tableName) continue;

    const windowStart = current.closeParen + 1;
    const windowEnd =
      i + 1 < fromCalls.length ? fromCalls[i + 1]!.start : masked.length;
    const slice = masked.slice(windowStart, windowEnd);

    const selectRe = /\.\s*select\s*\(/g;
    let selMatch: RegExpExecArray | null;
    while ((selMatch = selectRe.exec(slice)) !== null) {
      const absDotIdx = windowStart + selMatch.index;
      const openParen = absDotIdx + selMatch[0].length - 1;
      const closeParen = findJsCallCloseParen(source, openParen);
      if (closeParen === -1) continue;

      const arg = parseFirstCallArg(source, openParen, closeParen);
      if (!arg) continue; // Ignore 0-arg .select() (e.g., DOM input.select())

      const selLine = getLineNumber(source, absDotIdx);
      if (arg.isStaticString) {
        checkedSelectCount++;
        validateSelectExpression(
          arg.value,
          current.tableName,
          schema,
          file,
          selLine,
          errors,
        );
      } else {
        dynamicSelects.push({
          file,
          line: selLine,
          table: current.tableName,
          expr: arg.rawExpr,
        });
      }
    }
  }

  return { errors, checkedSelectCount, dynamicSelects };
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe("DB select columns guard", () => {
  const root = process.cwd();
  const migrationsDir = path.join(root, "supabase", "migrations");
  const schema = buildSchemaFromMigrations(migrationsDir);

  it("parses migration schema including quoted-comma defaults and multi-column alters", () => {
    expect(schema.has("orders")).toBe(true);
    expect(schema.has("products")).toBe(true);
    expect(schema.has("funnels")).toBe(true);
    expect(schema.get("funnels")?.has("payment_settings")).toBe(true);
    expect(schema.get("funnels")?.has("price_tiyin")).toBe(true);
    expect(schema.get("funnels")?.has("abandon_after_sec")).toBe(true);
    expect(schema.get("orders")?.has("subtotal_tiyin")).toBe(true);
    expect(schema.get("orders")?.has("customer_comment")).toBe(true);
    expect(schema.get("orders")?.has("lead_delivery_fee_tiyin")).toBe(true);
    expect(schema.get("orders")?.has("cancel_reason")).toBe(true);
    expect(schema.get("orders")?.has("unit_price_tiyin")).toBe(false);
    expect(schema.get("orders")?.has("comment")).toBe(false);
    expect(schema.get("products")?.has("name")).toBe(true);
    expect(schema.get("products")?.has("title")).toBe(false);
    expect(schema.get("products")?.has("price_tiyin")).toBe(false);
    expect(schema.get("funnel_offers")?.has("title")).toBe(true);
  });

  it("catches invalid columns, unknown tables, respects .from() boundaries, and ignores non-DB .from()", () => {
    const badSnippet = `
      db.from("orders").select("id, unit_price_tiyin, comment, products(title)");
      db.from("funnels").select("id, products(title, price_tiyin)");
      db.from("nonexistent_table").select("id");
      db.from("orders").update({ stage: "placed" });
      db.from("products").select("name");
      db.from("orders").select("id");
      db.from("products").select("number");
      Buffer.from("abc");
      Array.from(new Set([1, 2]));
      db.storage.from("funnel-media").upload("a.png", buf);
    `;

    const res = validateSourceDbSelects(badSnippet, "synthetic.ts", schema);
    const messages = res.errors.map((e) => e.message);

    expect(messages).toContain('unknown column "orders.unit_price_tiyin"');
    expect(messages).toContain('unknown column "orders.comment"');
    expect(messages).toContain('unknown column "products.title"');
    expect(messages).toContain('unknown column "products.price_tiyin"');
    expect(messages).toContain('unknown table "nonexistent_table"');
    expect(messages).toContain('unknown column "products.number"');
    expect(messages).not.toContain('unknown table "funnel-media"');
    expect(messages).not.toContain('unknown column "orders.name"');
    expect(res.checkedSelectCount).toBe(6);
  });

  it("rejects joins between tables without a foreign key (PostgREST PGRST200)", () => {
    const res = validateSourceDbSelects(
      `db.from("outbox").select("id, orders(number)");
       db.from("capi_events").select("id, orders(number)");
       db.from("order_events").select("id, orders!inner(id)");`,
      "synthetic.ts",
      schema,
    );
    expect(res.errors.map((e) => e.message)).toEqual([
      'no foreign key between "outbox" and "orders"',
    ]);
  });

  it("validates all literal .from().select() queries in src/ and scripts/", () => {
    const files = [
      ...collectSourceFiles(path.join(root, "src")),
      ...collectSourceFiles(path.join(root, "scripts")),
    ];

    const allErrors: SelectColumnError[] = [];
    const allDynamic: DynamicSelectRef[] = [];
    let totalChecked = 0;

    for (const fullPath of files) {
      const rel = path.relative(root, fullPath);
      const src = readFileSync(fullPath, "utf8");
      const res = validateSourceDbSelects(src, rel, schema);
      allErrors.push(...res.errors);
      allDynamic.push(...res.dynamicSelects);
      totalChecked += res.checkedSelectCount;
    }

    if (allDynamic.length > 0) {
      console.info(
        "DYNAMIC_SELECTS:",
        JSON.stringify(allDynamic, null, 2),
      );
    }
    console.info(`CHECKED_SELECT_COUNT=${totalChecked}`);

    const formatted = allErrors.map(
      (e) => `${e.file}:${e.line} — ${e.message}`,
    );
    expect(formatted).toEqual([]);
    expect(totalChecked).toBeGreaterThanOrEqual(100);
  });
});
