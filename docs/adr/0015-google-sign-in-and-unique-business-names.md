# ADR-0015: Sign in with Google, honest password reset, unique business names

- **Status:** Proposed. Needs approval by Daljir Technology.
- **Date:** 2026-12-28

## Context
The owner asked for real sign-in: "Continue with Google", a "Forgot password" that
works, and no two businesses with the same name (for example two "Botan Supermarket").

The Blueprint lists email and password sign-in only. Password reset sent nothing when no
email provider was configured, yet it still told the person a link was on its way. Reset
links are built from `WEB_ORIGIN`, which defaults to `http://localhost:3000`.

## Decision
1. **Google sign-in** uses OpenID Connect's authorization code flow with PKCE, state and
   nonce, on our own server. No third-party auth service is involved.
   - The ID token comes from Google's token endpoint over TLS, authenticated with our client
     secret. Its claims are checked: issuer, audience, expiry, nonce, and a verified email.
   - An account is found by its linked Google id, else by the same verified email (and is
     linked), else is created.
   - New people go to onboarding. Invitations work through Google too.
   - Accounts created through Google have no usable password until they set one with
     "Forgot password".
   - The redirect only ever goes to a path on our own site.
   - Google is switched on only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set.
2. **Email** can go through Resend's HTTPS API (`RESEND_API_KEY`, `EMAIL_FROM`) as well as
   SMTP. Resend needs no open mail port on the server. Reset emails have an HTML version.
3. **Password reset**
   - When no email provider is configured, it answers **503 `EMAIL_NOT_CONFIGURED`** for
     every address, so it still does not reveal who has an account.
   - The API logs an error at start-up if `WEB_ORIGIN` is still localhost in production.
4. **Unique business names**
   - Names are compared lower-cased, with outer spaces removed and inner spaces collapsed.
   - The database enforces this: a trigger fills `tenants.name_key`, and a unique index
     covers it. This holds for every code path, including races.
   - The API answers **409 `BUSINESS_NAME_TAKEN`**. Onboarding checks the name before its
     last step (`GET /businesses/name-available`).
   - Businesses that already share a name keep it in order of age. Later ones are renamed
     with " (2)", " (3)" so the index can be built. Their owners can rename them in Settings.

## Consequences
- Owners must create a Google OAuth client and set the redirect URI to
  `<WEB_ORIGIN>/api/v1/auth/google/callback`.
- The migration may rename duplicate businesses in production; the audit trail is the
  migration itself.
- Business names become part of public identity on the platform: one name, one business.
