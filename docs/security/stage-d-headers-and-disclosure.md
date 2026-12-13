# Stage D: response headers, `security.txt`, domain, firewall

Written 13 December 2026. Nothing here changes production. Items that need a decision from the owner are marked **Owner decision**.

## 1. Response headers (checked in `next.config.ts` and `middleware.ts`)

Already set on every response: Strict-Transport-Security (1 year, subdomains), X-Content-Type-Options nosniff, Referrer-Policy no-referrer, X-Frame-Options DENY, Cross-Origin-Opener-Policy same-origin, Cross-Origin-Resource-Policy same-origin, Permissions-Policy (camera, microphone, geolocation, payment off), X-Permitted-Cross-Domain-Policies none, and a per-request Content-Security-Policy with a fresh nonce (`script-src 'self' 'nonce-…' 'strict-dynamic'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`). `X-Powered-By` is removed (#208).

Not verified from here: the live response, because this sandbox cannot reach oasward.com. A real `curl -I https://oasward.com` and a scan of the result should be run by the owner or a tester.

Known gaps in this area: `style-src` allows `'unsafe-inline'` (inline styles are used by the framework); no `Cross-Origin-Embedder-Policy` (not needed without cross-origin isolation); HSTS has no `preload` (adding it is a one-way decision for the whole domain and every subdomain, so it is left to the owner).

## 2. `X-Matched-Path`

This header is added by the hosting platform (Vercel) in front of the application. It cannot be removed from `next.config.ts`, `middleware.ts` or route code, and `poweredByHeader: false` does not affect it. What it shows is the internal route pattern of a page, which is already visible from the public site and from the open page list. Status: **cannot be fixed in the application; accepted low risk**. Only the hosting provider could remove it. Do not describe it as fixed.

## 3. `/.well-known/security.txt` (RFC 9116)

The standard needs a real contact address and an expiry date. This repository must not publish a made-up contact, and the owner's personal address should not be published without the owner's say-so, so **the file is not added to the site yet**.

**Owner decision:** choose a monitored address (for example `security@` on the company domain once mail exists), then add the file below at `public/.well-known/security.txt` and redeploy. Re-date it at least every 12 months.

```
Contact: mailto:<the chosen monitored address>
Expires: <a date no more than 12 months away, in ISO 8601 with Z>
Preferred-Languages: en
Canonical: https://oasward.com/.well-known/security.txt
Policy: https://oasward.com/security
```

Check before publishing: the address receives mail; someone reads it; the `Policy` page says what testers may and may not do; the `Canonical` address returns the file with `content-type: text/plain`.

## 4. Domain and `www`

`middleware.ts` already redirects `www.oasward.com` and `oasward.vercel.app` to `https://oasward.com` with a 308. The domain and DNS records are not changed by this work. The founder register already lists the registrar correction for the `www` record as an owner task. Document only.

## 5. Firewall recommendations (not applied)

An earlier attempt to add rules was refused by Vercel (this connection cannot change the firewall), and rules are a production setting, so none were added. Suggested rules for the owner to add in Vercel, Firewall:

| Rule | Condition | Action |
|---|---|---|
| Sign-in | path starts with `/api/enter` | rate limit 60 per minute per IP, then 429 |
| Registration | path starts with `/api/register` | rate limit 20 per 10 minutes per IP, then 429 |
| Support access | path starts with `/api/support` and method POST | rate limit 30 per minute per IP, then 429 |

Keep the limits above the in-app counts (30 per minute per route group, see `rate-limiting.md`) so people see the polite in-app message first. Many phones on one mobile network share an address, so do not go lower. Review the firewall log after a week.

## Status

| Item | Status |
|---|---|
| Header set in code | Present; live response **not verified** from here |
| `X-Matched-Path` | NOT FIXED in the application; platform header; accepted low risk |
| `security.txt` | NEEDS OWNER APPROVAL (contact and expiry) |
| Domain / `www` | Document only; owner task |
| Firewall rules | NEEDS OWNER APPROVAL (production setting) |
