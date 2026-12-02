import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { SITE } from "./lib/site-config";

type ServerEntry = {
  fetch: (
    request: Request,
    env: unknown,
    ctx: unknown,
  ) => Promise<Response> | Response;
};

type WorkerExecutionContext = {
  waitUntil: (promise: Promise<unknown>) => void;
};

type TelemetryPayload = {
  name?: unknown;
  path?: unknown;
  detail?: unknown;
};

type D1Statement = {
  bind: (...values: unknown[]) => D1Statement;
  first: <T>() => Promise<T | null>;
  all: <T>() => Promise<{ results: T[] }>;
  run: () => Promise<unknown>;
};

type D1Database = {
  prepare: (query: string) => D1Statement;
};

type KvNamespace = {
  get: (key: string) => Promise<string | null>;
  put: (
    key: string,
    value: string,
    options?: { expirationTtl?: number },
  ) => Promise<void>;
};

type WorkerEnv = {
  DB?: D1Database;
  RATE_LIMIT?: KvNamespace;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  FCM_SERVICE_ACCOUNT?: string;
};

type Tenant = {
  id: string;
  display_name: string;
  settings_json: string;
};

type InquiryPayload = {
  name?: unknown;
  email?: unknown;
  phone?: unknown;
  date?: unknown;
  location?: unknown;
  services?: unknown;
  message?: unknown;
};

type AdminIdentity = { id: string; email?: string };
type AdminContext = { tenant: Tenant; identity: AdminIdentity };
type InquiryRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  wedding_date: string;
  location: string;
  services_json: string;
  message: string | null;
  created_at: string;
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,63}$/;
const phonePattern = /^\+?[0-9]{7,15}$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const maxInquiryBodyBytes = 4096;

type FcmServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
};

type RateLimit = { bucket: string; limit: number; windowSeconds: number };

function clientAddress(request: Request): string {
  const cloudflareAddress = request.headers.get("cf-connecting-ip");
  if (cloudflareAddress && /^[a-fA-F0-9:.]{3,64}$/.test(cloudflareAddress))
    return cloudflareAddress;
  const forwardedAddress = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  if (forwardedAddress && /^[a-fA-F0-9:.]{3,64}$/.test(forwardedAddress))
    return forwardedAddress;
  return "unknown";
}

function rateLimitResponse(windowSeconds: number): Response {
  return jsonResponse(
    { error: "Too many requests. Please try again shortly." },
    429,
    { "retry-after": String(windowSeconds) },
  );
}

function inquiryString(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
}

function jsonResponse(
  body: unknown,
  status = 200,
  additionalHeaders?: HeadersInit,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...additionalHeaders,
    },
  });
}

async function enforceRateLimit(
  request: Request,
  env: WorkerEnv,
  rule: RateLimit,
): Promise<Response | undefined> {
  // KV is deliberately only a coarse abuse-control layer. Its eventual
  // consistency means Cloudflare's edge DDoS layer and WAF remain the
  // authoritative flood protection.
  if (!env.RATE_LIMIT) return undefined;

  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % rule.windowSeconds);
  const key = `v1:${rule.bucket}:${windowStart}:${clientAddress(request)}`;
  const count = Number((await env.RATE_LIMIT.get(key)) ?? "0");
  if (!Number.isFinite(count) || count >= rule.limit) {
    return rateLimitResponse(
      Math.max(1, windowStart + rule.windowSeconds - now),
    );
  }

  await env.RATE_LIMIT.put(key, String(count + 1), {
    expirationTtl: rule.windowSeconds + 60,
  });
  return undefined;
}

function base64Url(value: ArrayBuffer | Uint8Array | string): string {
  const bytes =
    typeof value === "string"
      ? new TextEncoder().encode(value)
      : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function firebaseAccessToken(
  account: FcmServiceAccount,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: account.token_uri ?? "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signingInput = `${header}.${claims}`;
  const der = Uint8Array.from(
    atob(account.private_key.replace(/-----[^-]+-----|\s/g, "")),
    (character) => character.charCodeAt(0),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    der,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );
  const response = await fetch(
    account.token_uri ?? "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: `${signingInput}.${base64Url(signature)}`,
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok)
    throw new Error(`Firebase OAuth failed: ${response.status}`);
  const payload = (await response.json()) as { access_token?: unknown };
  if (typeof payload.access_token !== "string")
    throw new Error("Firebase OAuth returned no token");
  return payload.access_token;
}

async function sendInquiryPush(
  env: WorkerEnv,
  tenantId: string,
): Promise<void> {
  if (!env.DB || !env.FCM_SERVICE_ACCOUNT) return;
  let account: FcmServiceAccount;
  try {
    account = JSON.parse(env.FCM_SERVICE_ACCOUNT) as FcmServiceAccount;
    if (!account.project_id || !account.client_email || !account.private_key)
      return;
  } catch {
    console.error("FCM_SERVICE_ACCOUNT is invalid JSON");
    return;
  }
  const { results: tokens } = await env.DB.prepare(
    "SELECT token FROM push_tokens WHERE tenant_id = ?",
  )
    .bind(tenantId)
    .all<{ token: string }>();
  if (!tokens.length) return;
  const accessToken = await firebaseAccessToken(account);
  await Promise.all(
    tokens.map(async ({ token }) => {
      const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${accessToken}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token,
              notification: {
                title: "New SR Studio inquiry",
                body: "Open SR Studio Admin to review it.",
              },
              data: { path: "/admin/inbox", type: "inquiry" },
              android: { priority: "high" },
            },
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) console.error(`FCM send failed: ${response.status}`);
    }),
  );
}

async function handleInquiries(
  request: Request,
  env: WorkerEnv,
  ctx?: WorkerExecutionContext,
): Promise<Response> {
  if (!env.DB)
    return jsonResponse({ error: "Inquiry service unavailable" }, 503);

  const tenant = await resolveTenant(request, env.DB);
  if (!tenant) return jsonResponse({ error: "Unknown site" }, 404);

  if (
    request.method === "GET" &&
    new URL(request.url).pathname === "/api/inquiries/status"
  ) {
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS count, MAX(created_at) AS latest_at FROM inquiries WHERE tenant_id = ?",
    )
      .bind(tenant.id)
      .first<{ count: number | string; latest_at: string | null }>();
    return jsonResponse({
      count: Number(row?.count ?? 0),
      latestAt: row?.latest_at ?? null,
    });
  }

  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return new Response(null, { status: 415 });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (
    !Number.isFinite(declaredLength) ||
    declaredLength > maxInquiryBodyBytes
  ) {
    return new Response(null, { status: 413 });
  }

  const raw = await request.text();
  if (raw.length > maxInquiryBodyBytes)
    return new Response(null, { status: 413 });
  let payload: InquiryPayload;
  try {
    payload = JSON.parse(raw) as InquiryPayload;
  } catch {
    return jsonResponse({ error: "Invalid request" }, 400);
  }

  const name = inquiryString(payload.name, 100);
  const email = inquiryString(payload.email, 254);
  const phone = inquiryString(payload.phone, 16);
  const date = inquiryString(payload.date, 10);
  const location = inquiryString(payload.location, 150);
  const message =
    payload.message === undefined || payload.message === null
      ? null
      : inquiryString(payload.message, 1000);
  const services = Array.isArray(payload.services)
    ? payload.services
        .filter(
          (service): service is string =>
            typeof service === "string" &&
            service.trim().length > 0 &&
            service.trim().length <= 60,
        )
        .map((service) => service.trim())
    : [];

  if (
    !name ||
    !email ||
    !emailPattern.test(email) ||
    !phone ||
    !phonePattern.test(phone) ||
    !date ||
    !datePattern.test(date) ||
    !location ||
    services.length === 0 ||
    services.length > 8 ||
    (payload.message != null && !message)
  ) {
    return jsonResponse({ error: "Invalid inquiry" }, 400);
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO inquiries (id, tenant_id, name, email, phone, wedding_date, location, services_json, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      id,
      tenant.id,
      name,
      email,
      phone,
      date,
      location,
      JSON.stringify(services),
      message,
    )
    .run();
  if (ctx) ctx.waitUntil(sendInquiryPush(env, tenant.id));
  return jsonResponse({ id }, 201);
}

async function resolveTenant(
  request: Request,
  database: D1Database,
): Promise<Tenant | null> {
  const hostname = new URL(request.url).hostname.toLowerCase();
  const tenant = await database
    .prepare(
      "SELECT tenants.id, tenants.display_name, tenants.settings_json FROM tenant_domains INNER JOIN tenants ON tenants.id = tenant_domains.tenant_id WHERE tenant_domains.hostname = ? AND tenants.enabled = 1 LIMIT 1",
    )
    .bind(hostname)
    .first<Tenant>();

  // Local development remains useful before a hostname mapping has been added.
  if (tenant || (hostname !== "localhost" && hostname !== "127.0.0.1"))
    return tenant;
  return database
    .prepare(
      "SELECT id, display_name, settings_json FROM tenants WHERE id = 'sr-studio' AND enabled = 1 LIMIT 1",
    )
    .first<Tenant>();
}

function validDateRange(value: string | null): string | undefined {
  return value && datePattern.test(value) ? value : undefined;
}

async function adminContext(
  request: Request,
  env: WorkerEnv,
): Promise<AdminContext | Response> {
  if (!env.DB || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    console.error("Admin API authentication is not configured");
    return jsonResponse({ error: "Admin service unavailable" }, 503);
  }

  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return jsonResponse({ error: "Authentication required" }, 401);
  }

  const headers = {
    apikey: env.SUPABASE_PUBLISHABLE_KEY,
    authorization,
  };
  let identity: AdminIdentity;
  try {
    const response = await fetch(
      `${env.SUPABASE_URL.replace(/\/+$/, "")}/auth/v1/user`,
      { headers, signal: AbortSignal.timeout(10_000) },
    );
    if (!response.ok)
      return jsonResponse({ error: "Authentication required" }, 401);
    identity = (await response.json()) as AdminIdentity;
  } catch {
    return jsonResponse({ error: "Authentication unavailable" }, 503);
  }

  try {
    const response = await fetch(
      `${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/has_role`,
      {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ _user_id: identity.id, _role: "admin" }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok || (await response.json()) !== true)
      return jsonResponse({ error: "Admin access required" }, 403);
  } catch {
    return jsonResponse({ error: "Authorization unavailable" }, 503);
  }

  const tenant = await resolveTenant(request, env.DB);
  if (!tenant) return jsonResponse({ error: "Unknown site" }, 404);
  return { tenant, identity };
}

function isAdminContext(value: AdminContext | Response): value is AdminContext {
  return !(value instanceof Response);
}

function sanitizeInquiry(row: InquiryRow) {
  let services: string[] = [];
  try {
    const parsed = JSON.parse(row.services_json) as unknown;
    if (Array.isArray(parsed))
      services = parsed.filter(
        (item): item is string => typeof item === "string",
      );
  } catch {
    // A malformed legacy row must not take down the secure inbox.
  }
  return { ...row, services };
}

async function handleAdminApi(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  const context = await adminContext(request, env);
  if (!isAdminContext(context)) return context;
  const { tenant } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const database = env.DB!;

  if (path === "/api/admin/inquiries" && request.method === "GET") {
    const start = validDateRange(url.searchParams.get("start"));
    const end = validDateRange(url.searchParams.get("end"));
    if (
      (url.searchParams.has("start") && !start) ||
      (url.searchParams.has("end") && !end)
    )
      return jsonResponse({ error: "Invalid date range" }, 400);
    const statement =
      start && end
        ? database
            .prepare(
              "SELECT id, name, email, phone, wedding_date, location, services_json, message, created_at FROM inquiries WHERE tenant_id = ? AND wedding_date >= ? AND wedding_date <= ? ORDER BY wedding_date ASC, created_at DESC LIMIT 500",
            )
            .bind(tenant.id, start, end)
        : database
            .prepare(
              "SELECT id, name, email, phone, wedding_date, location, services_json, message, created_at FROM inquiries WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 50",
            )
            .bind(tenant.id);
    const { results } = await statement.all<InquiryRow>();
    return jsonResponse({ inquiries: results.map(sanitizeInquiry) });
  }

  if (path === "/api/admin/push-token" && request.method === "POST") {
    if (!request.headers.get("content-type")?.includes("application/json"))
      return new Response(null, { status: 415 });
    const length = Number(request.headers.get("content-length") ?? "0");
    if (!Number.isFinite(length) || length > 4096)
      return new Response(null, { status: 413 });
    let payload: { token?: unknown };
    try {
      payload = (await request.json()) as { token?: unknown };
    } catch {
      return jsonResponse({ error: "Invalid push token" }, 400);
    }
    const token = inquiryString(payload.token, 4096);
    if (!token || !/^[A-Za-z0-9:_-]+$/.test(token))
      return jsonResponse({ error: "Invalid push token" }, 400);
    await database
      .prepare(
        "INSERT INTO push_tokens (token, tenant_id, updated_at) VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT(token) DO UPDATE SET tenant_id = excluded.tenant_id, updated_at = excluded.updated_at",
      )
      .bind(token, tenant.id)
      .run();
    return new Response(null, {
      status: 204,
      headers: { "cache-control": "no-store" },
    });
  }

  if (path === "/api/admin/booking-notes") {
    if (request.method === "GET") {
      const start = validDateRange(url.searchParams.get("start"));
      const end = validDateRange(url.searchParams.get("end"));
      if (!start || !end)
        return jsonResponse({ error: "A valid date range is required" }, 400);
      const { results } = await database
        .prepare(
          "SELECT event_date, note, updated_at FROM booking_notes_d1 WHERE tenant_id = ? AND event_date >= ? AND event_date <= ? ORDER BY event_date ASC",
        )
        .bind(tenant.id, start, end)
        .all<{ event_date: string; note: string; updated_at: string }>();
      return jsonResponse({ bookings: results });
    }
    if (request.method === "PUT") {
      if (!request.headers.get("content-type")?.includes("application/json"))
        return new Response(null, { status: 415 });
      const declaredLength = Number(
        request.headers.get("content-length") ?? "0",
      );
      if (!Number.isFinite(declaredLength) || declaredLength > 4096)
        return new Response(null, { status: 413 });
      let payload: {
        date?: unknown;
        note?: unknown;
      };
      try {
        payload = (await request.json()) as { date?: unknown; note?: unknown };
      } catch {
        return jsonResponse({ error: "Invalid booking note" }, 400);
      }
      const date =
        typeof payload.date === "string" && datePattern.test(payload.date)
          ? payload.date
          : undefined;
      const note = inquiryString(payload.note, 80);
      if (!date || !note)
        return jsonResponse({ error: "Invalid booking note" }, 400);
      await database
        .prepare(
          "INSERT INTO booking_notes_d1 (tenant_id, event_date, note, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT(tenant_id, event_date) DO UPDATE SET note = excluded.note, updated_at = excluded.updated_at",
        )
        .bind(tenant.id, date, note)
        .run();
      return new Response(null, {
        status: 204,
        headers: { "cache-control": "no-store" },
      });
    }
    return new Response(null, { status: 405 });
  }

  if (path === "/api/admin/analytics" && request.method === "GET") {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const [events, viewCount, inquiryCount] = await Promise.all([
      database
        .prepare(
          "SELECT id, path, language, created_at FROM page_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 10000",
        )
        .bind(tenant.id)
        .all<{
          id: string;
          path: string;
          language: string | null;
          created_at: string;
        }>(),
      database
        .prepare(
          "SELECT COUNT(*) AS count FROM page_events WHERE tenant_id = ? AND created_at >= ?",
        )
        .bind(tenant.id, since)
        .first<{ count: number | string }>(),
      database
        .prepare(
          "SELECT COUNT(*) AS count FROM inquiries WHERE tenant_id = ? AND created_at >= ?",
        )
        .bind(tenant.id, since)
        .first<{ count: number | string }>(),
    ]);
    return jsonResponse({
      events: events.results,
      views: Number(viewCount?.count ?? 0),
      inquiries: Number(inquiryCount?.count ?? 0),
    });
  }

  if (path === "/api/admin/site-settings") {
    if (request.method === "GET") {
      try {
        return jsonResponse({
          settings: JSON.parse(tenant.settings_json) as unknown,
        });
      } catch {
        return jsonResponse({ error: "Stored settings are invalid" }, 503);
      }
    }
    if (request.method === "PUT") {
      if (!request.headers.get("content-type")?.includes("application/json"))
        return new Response(null, { status: 415 });
      const raw = await request.text();
      if (raw.length > 200_000) return new Response(null, { status: 413 });
      let payload: { settings?: unknown };
      try {
        payload = JSON.parse(raw) as { settings?: unknown };
      } catch {
        return jsonResponse({ error: "Invalid settings" }, 400);
      }
      if (
        !payload.settings ||
        typeof payload.settings !== "object" ||
        Array.isArray(payload.settings)
      )
        return jsonResponse({ error: "Invalid settings" }, 400);
      await database
        .prepare("UPDATE tenants SET settings_json = ? WHERE id = ?")
        .bind(JSON.stringify(payload.settings), tenant.id)
        .run();
      return new Response(null, {
        status: 204,
        headers: { "cache-control": "no-store" },
      });
    }
    return new Response(null, { status: 405 });
  }

  return new Response(null, { status: 404 });
}

async function handlePublicSiteSettings(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  if (!env.DB)
    return jsonResponse({ error: "Site configuration unavailable" }, 503);

  const tenant = await resolveTenant(request, env.DB);
  if (!tenant) return jsonResponse({ error: "Unknown site" }, 404);

  try {
    const settings = JSON.parse(tenant.settings_json) as unknown;
    return jsonResponse({
      tenant: { id: tenant.id, name: tenant.display_name },
      settings,
    });
  } catch {
    console.error(`Invalid settings JSON for tenant ${tenant.id}`);
    return jsonResponse({ error: "Site configuration unavailable" }, 503);
  }
}

function seoResponse(request: Request): Response | undefined {
  const url = new URL(request.url);
  const origin = url.origin;
  if (url.pathname === "/robots.txt") {
    return new Response(
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /auth\n\nSitemap: ${origin}/sitemap.xml\n`,
      {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "public, max-age=3600",
        },
      },
    );
  }
  if (url.pathname === "/sitemap.xml") {
    const lastModified = new Date().toISOString().slice(0, 10);
    const urls = [
      { path: "/", priority: "1.0", changefreq: "weekly" },
      {
        path: "/vulnerability-disclosure",
        priority: "0.4",
        changefreq: "monthly",
      },
    ];
    const entries = urls
      .map(
        ({ path, priority, changefreq }) =>
          `  <url>\n    <loc>${origin}${path}</loc>\n    <lastmod>${lastModified}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`,
      )
      .join("\n");
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`,
      {
        headers: {
          "content-type": "application/xml; charset=utf-8",
          "cache-control": "public, max-age=3600",
        },
      },
    );
  }
  if (url.pathname === "/.well-known/security.txt") {
    return new Response(
      `Contact: mailto:${SITE.email}\nPolicy: ${origin}/vulnerability-disclosure\nPreferred-Languages: en\n`,
      {
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "public, max-age=3600",
        },
      },
    );
  }
}

function secureResponse(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set(
    "strict-transport-security",
    "max-age=31536000; includeSubDomains",
  );
  headers.set("referrer-policy", "strict-origin-when-cross-origin");
  headers.set("cross-origin-opener-policy", "same-origin");
  headers.set(
    "permissions-policy",
    "camera=(), microphone=(), geolocation=(), payment=()",
  );
  headers.set("cross-origin-resource-policy", "same-origin");
  headers.set("x-permitted-cross-domain-policies", "none");
  headers.set(
    "content-security-policy",
    "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; script-src 'self' 'unsafe-inline' https://translate.google.com https://translate.googleapis.com https://translate-pa.googleapis.com https://www.gstatic.com https://*.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://translate.google.com https://*.gstatic.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://*.supabase.co https://*.google.com https://*.gstatic.com; media-src 'self' https://*.supabase.co; connect-src 'self' https://*.supabase.co https://translate.googleapis.com https://translate-pa.googleapis.com https://translate.google.com; frame-src 'self' blob: https://translate.google.com https://*.google.com;",
  );
  if (/^\/(admin|auth)(?:\/|$)/.test(new URL(request.url).pathname)) {
    headers.set("cache-control", "no-store, private");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleTelemetry(
  request: Request,
  env: WorkerEnv,
): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  if (!request.headers.get("content-type")?.includes("application/json"))
    return new Response(null, { status: 415 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > 2048) return new Response(null, { status: 413 });
  try {
    const payload = (await request.json()) as TelemetryPayload;
    const name =
      typeof payload.name === "string" ? payload.name.slice(0, 40) : "unknown";
    const path =
      typeof payload.path === "string" ? payload.path.slice(0, 200) : "/";
    const detail =
      typeof payload.detail === "string"
        ? payload.detail.slice(0, 240)
        : undefined;
    if (env.DB && name === "page_view") {
      const tenant = await resolveTenant(request, env.DB);
      if (tenant) {
        await env.DB.prepare(
          "INSERT INTO page_events (id, tenant_id, path, language) VALUES (?, ?, ?, ?)",
        )
          .bind(crypto.randomUUID(), tenant.id, path, detail ?? null)
          .run();
      }
    }
    console.log(
      JSON.stringify({
        event: "client_telemetry",
        name,
        path,
        detail,
        at: new Date().toISOString(),
      }),
    );
  } catch {
    return new Response(null, { status: 400 });
  }
  return new Response(null, {
    status: 204,
    headers: { "cache-control": "no-store" },
  });
}

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(
  response: Response,
): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(
    consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`),
  );
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as {
      unhandled?: unknown;
      message?: unknown;
    };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      const seo = seoResponse(request);
      if (seo) return secureResponse(request, seo);
      const workerEnv = (env ??
        (
          globalThis as typeof globalThis & {
            __env__?: WorkerEnv;
          }
        ).__env__) as WorkerEnv;
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) {
        const rule =
          url.pathname === "/api/inquiries" && request.method === "POST"
            ? { bucket: "inquiry", limit: 3, windowSeconds: 600 }
            : url.pathname === "/api/telemetry"
              ? { bucket: "telemetry", limit: 30, windowSeconds: 60 }
              : { bucket: "api", limit: 120, windowSeconds: 60 };
        const blocked = await enforceRateLimit(request, workerEnv, rule);
        if (blocked) return secureResponse(request, blocked);
      }
      if (url.pathname === "/api/telemetry") {
        return secureResponse(
          request,
          await handleTelemetry(request, workerEnv),
        );
      }
      if (url.pathname === "/api/public/site-settings") {
        return secureResponse(
          request,
          await handlePublicSiteSettings(request, workerEnv),
        );
      }
      if (/^\/api\/inquiries(?:\/status)?$/.test(url.pathname)) {
        // Nitro's Cloudflare service loader forwards only the Request to this
        // server entry. Its outer Worker handler exposes bindings here instead.
        return secureResponse(
          request,
          await handleInquiries(
            request,
            workerEnv,
            ctx as WorkerExecutionContext,
          ),
        );
      }
      if (url.pathname.startsWith("/api/admin/")) {
        return secureResponse(
          request,
          await handleAdminApi(request, workerEnv),
        );
      }
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return secureResponse(
        request,
        await normalizeCatastrophicSsrResponse(response),
      );
    } catch (error) {
      console.error(error);
      return secureResponse(
        request,
        new Response(renderErrorPage(), {
          status: 500,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
  },
};
