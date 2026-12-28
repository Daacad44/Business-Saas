import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { env, isProd } from "../../lib/env.js";
import { logger } from "../../lib/logger.js";
import { hashPassword } from "../../lib/password.js";
import { prisma } from "../../lib/prisma.js";
import { acceptInvitationFor, issueSession } from "./auth.service.js";

/**
 * Sign in with Google (OpenID Connect, authorization code flow with PKCE).
 *
 * /auth/google/start sends the browser to Google with a one-time state, nonce and
 * PKCE challenge kept in a short-lived httpOnly cookie. /auth/google/callback swaps the
 * code for an ID token directly with Google (server to server, with the client secret),
 * checks it, then signs the person in: by their linked Google account, else by their
 * verified email (linking it), else by creating the account.
 */

const GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);
const FLOW_COOKIE = "daljir_oauth";
const FLOW_TTL_MS = 10 * 60 * 1000;
const COOKIE_PATH = "/api/v1/auth/google";

export function googleEnabled(): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function redirectUri(): string {
  return env.GOOGLE_REDIRECT_URI ?? `${env.WEB_ORIGIN}/api/v1/auth/google/callback`;
}

const base64url = (buffer: Buffer) => buffer.toString("base64url");

/** Only a path on this site, so the redirect can never be sent elsewhere. */
function safeNext(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return null;
  }
  return value.slice(0, 300);
}

type Flow = { state: string; nonce: string; verifier: string; next: string | null; invite: string | null };

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function fail(res: Response, reason: string) {
  return res.redirect(303, `${env.WEB_ORIGIN}/login?error=${encodeURIComponent(reason)}`);
}

export async function startGoogle(req: Request, res: Response) {
  if (!googleEnabled()) return fail(res, "google_unavailable");
  const flow: Flow = {
    state: base64url(randomBytes(24)),
    nonce: base64url(randomBytes(24)),
    verifier: base64url(randomBytes(48)),
    next: safeNext(req.query.next),
    invite: typeof req.query.invite === "string" ? req.query.invite.slice(0, 200) : null,
  };
  res.cookie(FLOW_COOKIE, Buffer.from(JSON.stringify(flow)).toString("base64url"), {
    httpOnly: true,
    secure: env.COOKIE_SECURE || isProd,
    sameSite: "lax",
    path: COOKIE_PATH,
    maxAge: FLOW_TTL_MS,
  });
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: base64url(createHash("sha256").update(flow.verifier).digest()),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return res.redirect(303, `${GOOGLE_AUTHORIZE}?${params.toString()}`);
}

function readFlow(req: Request): Flow | null {
  const raw = req.cookies?.[FLOW_COOKIE] as string | undefined;
  if (!raw) return null;
  try {
    const flow = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<Flow>;
    if (typeof flow.state !== "string" || typeof flow.nonce !== "string" || typeof flow.verifier !== "string") {
      return null;
    }
    return {
      state: flow.state,
      nonce: flow.nonce,
      verifier: flow.verifier,
      next: safeNext(flow.next),
      invite: flow.invite ?? null,
    };
  } catch {
    return null;
  }
}

export type GoogleIdentity = { sub: string; email: string; name: string };

/**
 * The ID token comes straight from Google's token endpoint over TLS, authenticated with our
 * client secret, so its claims are checked rather than its signature (OpenID Connect Core 3.1.3.7).
 */
export function readIdToken(idToken: string, nonce: string, now = Date.now()): GoogleIdentity | null {
  const [, payload] = idToken.split(".");
  if (!payload) return null;
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) return null;
  if (!audience.includes(env.GOOGLE_CLIENT_ID)) return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now) return null;
  if (typeof claims.nonce !== "string" || !sameText(claims.nonce, nonce)) return null;
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 64) return null;
  // Only an address Google has verified may sign in to, or link with, an account.
  if (typeof claims.email !== "string" || (claims.email_verified !== true && claims.email_verified !== "true"))
    return null;
  const email = claims.email.trim().toLowerCase();
  const name =
    typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 120) : email.split("@")[0]!;
  return { sub: claims.sub, email, name };
}

async function exchangeCode(code: string, verifier: string): Promise<string | null> {
  const response = await fetch(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    logger.warn("Google token exchange refused", { status: response.status });
    return null;
  }
  const body = (await response.json()) as { id_token?: unknown };
  return typeof body.id_token === "string" ? body.id_token : null;
}

/** The person's account for this Google identity: linked, matched by email, or new. */
async function accountFor(identity: GoogleIdentity, ipAddress: string | null) {
  const linked = await prisma.user.findUnique({ where: { googleSubject: identity.sub } });
  if (linked) return { user: linked, created: false };

  const byEmail = await prisma.user.findUnique({ where: { email: identity.email } });
  if (byEmail) {
    const user = await prisma.user.update({
      where: { id: byEmail.id },
      data: { googleSubject: identity.sub, emailVerifiedAt: byEmail.emailVerifiedAt ?? new Date() },
    });
    await writeAudit({
      userId: user.id,
      action: "auth.google_linked",
      entityType: "User",
      entityId: user.id,
      ipAddress,
    });
    return { user, created: false };
  }

  // No password yet: an unguessable one is stored, and "forgot password" can set a real one.
  const user = await prisma.user.create({
    data: {
      email: identity.email,
      fullName: identity.name,
      googleSubject: identity.sub,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(randomBytes(32).toString("base64url")),
      status: "ACTIVE",
    },
  });
  await writeAudit({
    userId: user.id,
    action: "auth.register",
    entityType: "User",
    entityId: user.id,
    ipAddress,
    after: { method: "google" },
  });
  return { user, created: true };
}

export async function googleCallback(req: Request, res: Response) {
  const flow = readFlow(req);
  res.clearCookie(FLOW_COOKIE, { path: COOKIE_PATH });
  if (!googleEnabled()) return fail(res, "google_unavailable");
  if (typeof req.query.error === "string") return fail(res, "google_cancelled");
  const code = typeof req.query.code === "string" ? req.query.code : null;
  const state = typeof req.query.state === "string" ? req.query.state : "";
  if (!flow || !code || !sameText(state, flow.state)) return fail(res, "google_failed");

  try {
    const idToken = await exchangeCode(code, flow.verifier);
    const identity = idToken ? readIdToken(idToken, flow.nonce) : null;
    if (!identity) return fail(res, "google_failed");

    const ipAddress = clientIp(req.ip);
    const { user } = await accountFor(identity, ipAddress);
    if (user.status !== "ACTIVE") return fail(res, "account_disabled");

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await writeAudit({
      userId: user.id,
      action: "auth.login",
      entityType: "User",
      entityId: user.id,
      ipAddress,
      after: { method: "google" },
    });
    let joinedBusinessId: string | null = null;
    if (flow.invite) {
      try {
        joinedBusinessId = await acceptInvitationFor({ userId: user.id, email: user.email }, flow.invite, ipAddress);
      } catch {
        // Signed in, but the invitation did not apply (expired, or sent to another address).
        await issueSession(user.id, req, res);
        return fail(res, "invite_failed");
      }
    }
    const session = await issueSession(user.id, req, res, joinedBusinessId);
    const home = session.currentMembership ? (flow.next ?? "/dashboard") : "/onboarding";
    return res.redirect(303, `${env.WEB_ORIGIN}${home}`);
  } catch (error) {
    logger.error("Google sign-in failed", { error: error instanceof Error ? error.message : "unknown error" });
    return fail(res, "google_failed");
  }
}
