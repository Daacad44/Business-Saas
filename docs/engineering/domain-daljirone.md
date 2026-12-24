# daljirone.com

| Address | Service | Port | Notes |
|---|---|---|---|
| `daljirone.com` | web | 3000 | The product: landing page, sign-up, workspace |
| `www.daljirone.com` | web | 3000 | Redirect to `daljirone.com` |
| `admin.daljirone.com` | admin | 3000 | Platform administration (Super Admins only) |
| `api.daljirone.com` | api | 4000 | `/health`, `/ready`, webhooks from message providers |

Settings: `deploy/production.env.example`.

## DNS

Point every name at the server that runs Coolify:

| Type | Name | Value |
|---|---|---|
| A | `@` | server IPv4 |
| A | `www` | server IPv4 |
| A | `admin` | server IPv4 |
| A | `api` | server IPv4 |

Add the SPF, DKIM and DMARC records your email provider gives you for
`daljirone.com`, so password reset emails do not land in spam.

## Coolify

1. On each service, set its domain with `https://` so Coolify requests the certificate.
2. Web and admin: `API_ORIGIN` = the API's internal address, ticked
   **Available at build time**, then redeploy.
3. API and worker: the variables in `deploy/production.env.example`.
4. Check: `https://api.daljirone.com/health` answers, and signing in at
   `https://daljirone.com` keeps you signed in after reloading the page.

## Why cookies are not shared between subdomains

`COOKIE_DOMAIN` stays empty. Each site keeps its own cookies, so a session
made at `daljirone.com` is never sent to `admin.daljirone.com`. Do not set it to
`.daljirone.com`.
