import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_ASSET_BYTES } from "@/lib/funnel/content-assets";
import { handleAdminMediaUpload } from "@/lib/admin/upload-handler";

const WS_ID = "11111111-1111-4111-8111-111111111111";
const FUNNEL_ID = "22222222-2222-4222-8222-222222222222";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

function makeRequest(options: {
  origin?: string | null;
  file?: File;
  workspaceId?: string;
  funnelId?: string;
  cookie?: string;
}) {
  const form = new FormData();
  if (options.workspaceId !== undefined) {
    form.append("workspaceId", options.workspaceId);
  }
  if (options.funnelId !== undefined) {
    form.append("funnelId", options.funnelId);
  }
  if (options.file) {
    form.append("file", options.file);
  }

  const headers: Record<string, string> = {};
  if (options.origin !== null) {
    headers.origin = options.origin ?? "http://localhost:3000";
  }
  if (options.cookie) {
    headers.cookie = options.cookie;
  }

  return new Request("http://localhost:3000/api/admin/upload", {
    method: "POST",
    headers,
    body: form,
  });
}

function makeMockDb(options?: { funnelFound?: boolean }) {
  const auditInserts: Record<string, unknown>[] = [];
  const uploads: { path: string; contentType: string }[] = [];

  const db = {
    storage: {
      getBucket: vi.fn(async () => ({ data: { public: true }, error: null })),
      createBucket: vi.fn(async () => ({ error: null })),
      from: vi.fn(() => ({
        upload: vi.fn(
          async (path: string, _buf: Buffer, opts: { contentType: string }) => {
            uploads.push({ path, contentType: opts.contentType });
            return { error: null };
          },
        ),
      })),
    },
    from: vi.fn((table: string) => {
      if (table === "workspaces") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: WS_ID, slug: "demo-shop" },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "funnels") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data:
                    options?.funnelFound === false
                      ? null
                      : { id: FUNNEL_ID, slug: "demo-funnel", workspace_id: WS_ID },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === "admin_audit_log") {
        return {
          insert: vi.fn(async (row: Record<string, unknown>) => {
            auditInserts.push(row);
            return { error: null };
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  } as unknown as SupabaseClient;

  return { db, auditInserts, uploads };
}

describe("handleAdminMediaUpload", () => {
  const validAdminDeps = {
    getUser: async () => ({ id: "u1", email: "founder@sellera.uz" }),
    signOut: async () => {},
    adminEmailsEnv: "founder@sellera.uz",
  };

  it("rejects cross-origin requests with 403", async () => {
    const res = await handleAdminMediaUpload(
      makeRequest({
        origin: "https://evil.example",
        workspaceId: WS_ID,
        funnelId: FUNNEL_ID,
        file: new File([VALID_PNG], "photo.png", { type: "image/png" }),
      }),
      { adminAccessDeps: validAdminDeps },
    );
    expect(res.status).toBe(403);
  });

  it("rejects unauthenticated requests with 401 even when E2E admin cookie is sent", async () => {
    const res = await handleAdminMediaUpload(
      makeRequest({
        cookie: "sellera_e2e_admin=1",
        workspaceId: WS_ID,
        funnelId: FUNNEL_ID,
        file: new File([VALID_PNG], "photo.png", { type: "image/png" }),
      }),
      {
        adminAccessDeps: {
          getUser: async () => null,
          signOut: async () => {},
          adminEmailsEnv: "founder@sellera.uz",
        },
      },
    );
    expect(res.status).toBe(401);
  });

  it("rejects SVG and spoofed magic bytes with 400", async () => {
    const svgFile = new File(["<svg></svg>"], "evil.svg", {
      type: "image/svg+xml",
    });
    const svgRes = await handleAdminMediaUpload(
      makeRequest({ workspaceId: WS_ID, funnelId: FUNNEL_ID, file: svgFile }),
      { adminAccessDeps: validAdminDeps },
    );
    expect(svgRes.status).toBe(400);

    const fakeJpg = new File(["<svg>not jpg</svg>"], "fake.jpg", {
      type: "image/jpeg",
    });
    const fakeRes = await handleAdminMediaUpload(
      makeRequest({ workspaceId: WS_ID, funnelId: FUNNEL_ID, file: fakeJpg }),
      { adminAccessDeps: validAdminDeps },
    );
    expect(fakeRes.status).toBe(400);
  });

  it("rejects files larger than 3 MB with 413", async () => {
    const oversized = Buffer.concat([
      VALID_PNG,
      Buffer.alloc(MAX_ASSET_BYTES + 1 - VALID_PNG.length),
    ]);
    const file = new File([oversized], "big.png", { type: "image/png" });
    const res = await handleAdminMediaUpload(
      makeRequest({ workspaceId: WS_ID, funnelId: FUNNEL_ID, file }),
      { adminAccessDeps: validAdminDeps },
    );
    expect(res.status).toBe(413);
  });

  it("returns 404 when funnel does not belong to workspaceId", async () => {
    const { db } = makeMockDb({ funnelFound: false });
    const res = await handleAdminMediaUpload(
      makeRequest({
        workspaceId: WS_ID,
        funnelId: FUNNEL_ID,
        file: new File([VALID_PNG], "ok.png", { type: "image/png" }),
      }),
      {
        db,
        adminAccessDeps: validAdminDeps,
        supabaseUrl: "https://proj.supabase.co",
      },
    );
    expect(res.status).toBe(404);
  });

  it("uploads valid PNG to funnel-media via buildStorageObjectPath and writes audit log", async () => {
    const { db, auditInserts, uploads } = makeMockDb();
    const res = await handleAdminMediaUpload(
      makeRequest({
        workspaceId: WS_ID,
        funnelId: FUNNEL_ID,
        file: new File([VALID_PNG], "ok.png", { type: "image/png" }),
      }),
      {
        db,
        adminAccessDeps: validAdminDeps,
        supabaseUrl: "https://proj.supabase.co",
      },
    );
    expect(res.status).toBe(200);
    expect(String(res.body.url)).toMatch(
      /^https:\/\/proj\.supabase\.co\/storage\/v1\/object\/public\/funnel-media\/demo-shop\/demo-funnel\/[0-9a-f]{12}\.png$/,
    );
    expect(uploads).toHaveLength(1);
    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0].action).toBe("media.uploaded");
    expect(auditInserts[0].before).toBeNull();
  });
});
