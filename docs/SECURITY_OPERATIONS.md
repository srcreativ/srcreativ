# Security operations

## Protections deployed with the Worker

- Cloudflare automatically absorbs network-layer DDoS traffic before it reaches the Worker.
- Every `/api/*` request is subject to a per-IP KV-backed rate limit.
- The public inquiry endpoint is limited to **3 requests per IP every 10 minutes**.
- Telemetry is limited to **30 requests per IP each minute**; all other API endpoints use **120 requests per IP each minute**.
- Requests that exceed a limit receive `429 Too Many Requests` and `Retry-After`.
- Inquiry and telemetry bodies are JSON-only and size-limited. Inquiry fields are validated before storage.
- Dynamic JSON and admin responses are not cacheable. Responses include CSP, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, COOP, CORP, Permissions-Policy, and Referrer-Policy.

KV is eventually consistent, so these limits are a practical application-layer brake, not a replacement for Cloudflare's edge DDoS controls or a WAF rule.

## Required dashboard setup

When a custom domain is attached to Cloudflare, configure these in **Security → WAF** for the production zone:

1. Turn on **Bot Fight Mode** (or Super Bot Fight Mode if available).
2. Create a rate-limiting rule for `POST /api/inquiries`: block or Managed Challenge after 3 requests in 10 minutes per IP.
3. Create a broader rule for `/api/*`: Managed Challenge after 120 requests in one minute per IP.
4. Keep Cloudflare's DDoS protection enabled. Do not expose the Worker through a non-Cloudflare origin.

## Turnstile (recommended next)

Create a managed Turnstile widget for the production domain and localhost, then store its secret with:

```sh
wrangler secret put TURNSTILE_SECRET
```

The inquiry form must only enforce Turnstile after the widget site key and server-side Siteverify integration are deployed together. Do not put the secret in Git, an Android app, or browser code.
