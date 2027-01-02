/**
 * Mahalliy "Supabase": toza baza + hamma migratsiya, PostgREST, oddiy kirish (auth) va
 * Telegram, Meta, Oson Pochta, GAPI va CRM o'rniga yozib boruvchi soxta server. Haqiqiy xizmatga so'rov ketmaydi.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage } from "node:http";
import { DB_NAME, DB_URL, HOST, isolatedEnv, JWT_SECRET, PASSWORD, PG_URL, REST_PORT, SERVICE_KEY, signJwt, STACK_PORT } from "./env";

const psql = (url: string, args: string[]) =>
  execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-q", "-At", ...args], { encoding: "utf8" });

psql(PG_URL, ["-c", `drop database if exists ${DB_NAME} with (force)`, "-c", `create database ${DB_NAME}`]);
const migrations = readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort();
for (const file of ["supabase/tests/ci-prelude.sql", ...migrations.map((f) => `supabase/migrations/${f}`)]) {
  psql(DB_URL, ["-1", "-f", file]);
}
psql(DB_URL, ["-c", "alter table auth.users add column email text unique"]);

const bin = process.env.POSTGREST_BIN ?? ".integration/postgrest";
if (!existsSync(bin)) throw new Error(`PostgREST topilmadi (${bin}). Avval: bash tests/integration/postgrest.sh`);
const rest = spawn(bin, [], {
  stdio: ["ignore", "ignore", "inherit"],
  env: isolatedEnv({
    PGRST_DB_URI: DB_URL,
    PGRST_DB_SCHEMAS: "public",
    PGRST_DB_ANON_ROLE: "anon",
    PGRST_JWT_SECRET: JWT_SECRET,
    PGRST_SERVER_HOST: HOST,
    PGRST_SERVER_PORT: String(REST_PORT),
    PGRST_DB_MAX_ROWS: "1000",
    PGRST_LOG_LEVEL: "error",
  }, process.env, []) as NodeJS.ProcessEnv,
});
const stop = () => {
  rest.kill();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
rest.on("exit", (code) => process.exit(code ?? 1));

interface ExternalCall {
  service: "telegram" | "meta" | "pochta" | "gapi" | "crm";
  path: string;
  body: Record<string, unknown>;
}
let calls: ExternalCall[] = [];
/** Xizmat → HTTP kodi: shu xizmat "ishlamayapti" holatini sinash uchun. */
let failures: Partial<Record<ExternalCall["service"], number>> = {};
/** Matni shu parchani o'z ichiga olgan Telegram so'rovi "yo'lda qoladi": `release` gacha qabul qilinmaydi. */
let holdMatch: string | null = null;
/** Berilsa har so'rov shuncha ms kechikib, lekin muvaffaqiyatli javob oladi. */
let holdMs = 0;
let held: (() => void)[] = [];
const releaseHeld = () => {
  holdMatch = null;
  held.forEach((resume) => resume());
  held = [];
};
let messageId = 100;
/** Haqiqiy xizmatdagidek: bitta Idempotency-Key bilan qayta kelgan so'rov ikkinchi jo'natma yoki qo'ng'iroq ochmaydi. */
const created = new Map<string, unknown>();
/** Sinov davomida yaratilgan yoki almashtirilgan parollar. Qolgan hamma akkaunt umumiy `PASSWORD` bilan kiradi. */
const passwords = new Map<string, string>();
/** Guruhdan o'chirilgan kartalar: ularni tahrirlab bo'lmaydi. */
let gone = new Set<number>();
const files = new Map<string, { type: string; data: Buffer }>();

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

const authUser = (id: string, email: string) => ({
  id, email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {},
  created_at: "2027-01-01T00:00:00Z",
});

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://stack");
  const json = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  try {
    if (url.pathname.startsWith("/rest/v1/")) {
      const proxied = httpRequest(
        {
          host: "127.0.0.1",
          port: REST_PORT,
          method: req.method,
          path: req.url!.slice("/rest/v1".length),
          headers: req.headers,
        },
        (upstream) => {
          res.writeHead(upstream.statusCode ?? 502, upstream.headers);
          upstream.pipe(res);
        },
      );
      proxied.on("error", () => json(503, { message: "postgrest" }));
      req.pipe(proxied);
      return;
    }
    if (url.pathname === "/auth/v1/token") {
      const { email, password } = JSON.parse(await readBody(req)) as { email: string; password: string };
      const id = findUser(email);
      if (!id || password !== (passwords.get(id) ?? PASSWORD)) return json(400, { error_code: "invalid_credentials", msg: "invalid" });
      return json(200, {
        access_token: signJwt({ sub: id, email, role: "authenticated", aud: "authenticated" }),
        token_type: "bearer", expires_in: 360000, expires_at: 4102444800, refresh_token: "integration",
        user: authUser(id, email),
      });
    }
    if (url.pathname === "/auth/v1/user") {
      const token = req.headers.authorization?.replace("Bearer ", "") ?? "";
      const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString() || "{}") as {
        sub?: string; email?: string;
      };
      if (!claims.sub || signJwt({ sub: claims.sub, email: claims.email, role: "authenticated", aud: "authenticated" }) !== token) {
        return json(401, { msg: "invalid token" });
      }
      return json(200, authUser(claims.sub, claims.email ?? ""));
    }
    // Akkaunt ochish va parol almashtirish: faqat service kalit bilan, haqiqiy Auth'dagi kabi
    const account = /^\/auth\/v1\/admin\/users(?:\/([0-9a-f-]{36}))?$/.exec(url.pathname);
    if (account) {
      if (req.headers.authorization !== `Bearer ${SERVICE_KEY}`) return json(403, { msg: "not_admin" });
      const body = JSON.parse((await readBody(req)) || "{}") as { email?: string; password?: string };
      if (req.method === "GET") {
        const rows = psql(DB_URL, ["-c", "select id || ' ' || coalesce(email, '') from auth.users"]).trim().split("\n").filter(Boolean);
        return json(200, { users: rows.map((row) => authUser(row.split(" ")[0], row.split(" ")[1])) });
      }
      let id = account[1];
      if (req.method === "POST" && body.email) {
        if (findUser(body.email)) return json(422, { error_code: "email_exists", msg: "A user with this email address has already been registered" });
        psql(DB_URL, ["-c", `insert into auth.users(email) values ('${body.email.replace(/'/g, "''")}')`]);
        id = findUser(body.email);
      }
      if (!id) return json(404, { msg: "user not found" });
      if (body.password) passwords.set(id, body.password);
      return json(200, authUser(id, body.email ?? ""));
    }
    // Storage: fayl xotirada turadi, sinov tugashi bilan yo'qoladi
    if (url.pathname.startsWith("/storage/v1/")) {
      const path = url.pathname.slice("/storage/v1/".length);
      if (path.startsWith("bucket")) return json(200, { id: "funnel-media", name: "funnel-media", public: true });
      if (req.method === "GET") {
        const file = files.get(path.replace("object/public/", "object/"));
        if (!file) return json(404, {});
        res.writeHead(200, { "content-type": file.type });
        return res.end(file.data);
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      files.set(path, { type: req.headers["content-type"] ?? "application/octet-stream", data: Buffer.concat(chunks) });
      return json(200, { Key: path, Id: path });
    }
    if (url.pathname === "/auth/v1/logout") return json(204, {});
    const external = /^\/external\/(telegram|meta|pochta|gapi|crm)(\/.*)$/.exec(url.pathname);
    if (external) {
      const service = external[1] as ExternalCall["service"];
      const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
      delete body.access_token;
      if (gone.has(Number(body.message_id))) return json(400, { ok: false, error_code: 400, description: "Bad Request: message to edit not found" });
      const key = `${service} ${req.headers["idempotency-key"] ?? req.headers["x-sellera-event-id"] ?? ""} ${req.headers["x-api-key"] ?? req.headers.authorization ?? ""}`;
      if (holdMatch && `${JSON.stringify(body)} ${service === "telegram" ? "" : key + external[2]}`.includes(holdMatch)) {
        await new Promise<void>((resume) => (holdMs ? setTimeout(resume, holdMs) : held.push(resume)));
      }
      const failure = failures[service];
      if (failure) return json(failure, { ok: false, error_code: failure, description: "integration failure" });
      if (service === "pochta" && req.method === "GET") {
        const ref = url.searchParams.get("external_ref");
        return json(200, { shipments: [...created.values()].filter((s) => (s as { external_ref?: string }).external_ref === ref) });
      }
      calls.push({ service, path: external[2].replace(/^\/bot[^/]+/, ""), body });
      if (service === "crm") return json(200, {});
      if (service === "pochta" || service === "gapi") {
        if (!created.has(key)) {
          const id = `${service}-${created.size + 1}`;
          created.set(key, service === "gapi"
            ? { id, status: "created", room: null }
            : { tracking: id, external_ref: body.external_ref, status: "created", is_test: Boolean(body.test), cod_amount: body.cod_amount });
        }
        return json(201, service === "gapi" ? { call: created.get(key) } : { shipment: created.get(key) });
      }
      return json(200, service === "telegram"
        ? { ok: true, result: { message_id: (messageId += 1) } }
        : { events_received: 1, fbtrace_id: "integration" });
    }
    if (url.pathname === "/control/calls") return json(200, calls);
    if (url.pathname === "/control/reset") {
      calls = [];
      failures = {};
      gone = new Set();
      releaseHeld();
      return json(200, {});
    }
    if (url.pathname === "/control/hold") {
      const hold = JSON.parse(await readBody(req)) as { match: string; ms?: number };
      holdMatch = hold.match;
      holdMs = hold.ms ?? 0;
      return json(200, {});
    }
    if (url.pathname === "/control/gone") {
      gone.add((JSON.parse(await readBody(req)) as { id: number }).id);
      return json(200, {});
    }
    if (url.pathname === "/control/held") return json(200, held.length);
    if (url.pathname === "/control/release") {
      releaseHeld();
      return json(200, {});
    }
    if (url.pathname === "/control/fail") {
      failures = JSON.parse(await readBody(req)) as typeof failures;
      return json(200, {});
    }
    if (url.pathname === "/ready") {
      const probe = await fetch(`http://127.0.0.1:${REST_PORT}/`).catch(() => null);
      return json(probe?.ok ? 200 : 503, {});
    }
    return json(404, { message: `stack: ${url.pathname}` });
  } catch (err) {
    console.error("[stack]", err);
    json(500, { message: "stack error" });
  }
}).listen(STACK_PORT, HOST);

function findUser(email: string): string {
  const safe = email.replace(/'/g, "''");
  return psql(DB_URL, ["-c", `select id from auth.users where email = '${safe}'`]).trim();
}
