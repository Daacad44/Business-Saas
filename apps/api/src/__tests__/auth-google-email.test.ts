import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Sign in with Google and password reset email, with both providers switched on.
 * Google and Resend are never called: fetch is replaced and answers as they would.
 */
process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "test-secret";
process.env.RESEND_API_KEY = "re_test_key";
process.env.EMAIL_FROM = "Daljir One <no-reply@daljirone.test>";

const run = Date.now().toString(36);
const realFetch = globalThis.fetch;
type Sent = { url: string; body: string };
let sent: Sent[] = [];
let idTokenClaims: Record<string, unknown> = {};

function fakeIdToken(claims: Record<string, unknown>) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "RS256" })}.${part(claims)}.signature`;
}

let app: import("express").Express;
let prisma: typeof import("../lib/prisma.js").prisma;

beforeAll(async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      sent.push({ url, body: String(init?.body) });
      return new Response(JSON.stringify({ id_token: fakeIdToken(idTokenClaims) }), { status: 200 });
    }
    if (url.startsWith("https://api.resend.com/")) {
      sent.push({ url, body: String(init?.body) });
      return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
    }
    return realFetch(input, init);
  });
  app = (await import("../app.js")).createApp();
  ({ prisma } = await import("../lib/prisma.js"));
});

afterAll(() => vi.restoreAllMocks());
beforeEach(() => {
  sent = [];
});

/** Walks the browser through Google: start, then the callback Google would send back. */
async function signInWithGoogle(claims: (nonce: string) => Record<string, unknown>, next?: string) {
  const agent = request.agent(app);
  const start = await agent.get(`/api/v1/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  expect(start.status).toBe(303);
  const google = new URL(start.headers.location as string);
  expect(google.origin + google.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(google.searchParams.get("code_challenge_method")).toBe("S256");
  idTokenClaims = claims(google.searchParams.get("nonce")!);
  const callback = await agent.get(
    `/api/v1/auth/google/callback?code=abc&state=${encodeURIComponent(google.searchParams.get("state")!)}`,
  );
  return { agent, callback };
}

const claimsFor =
  (email: string, sub: string, extra: Record<string, unknown> = {}) =>
  (nonce: string) => ({
    iss: "https://accounts.google.com",
    aud: process.env.GOOGLE_CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 300,
    nonce,
    sub,
    email,
    email_verified: true,
    name: "Abdi Google",
    ...extra,
  });

describe("providers", () => {
  it("tells the sign-in page which options are on", async () => {
    const res = await request(app).get("/api/v1/auth/providers");
    expect(res.body.data).toEqual({ google: true, passwordReset: true });
  });
});

describe("Sign in with Google", () => {
  it("creates the account on first sign-in, sends a new person to onboarding, and signs in again by Google id", async () => {
    const email = `g-new-${run}@gmail.test`;
    const first = await signInWithGoogle(claimsFor(email, `sub-new-${run}`));
    expect(first.callback.status).toBe(303);
    expect(first.callback.headers.location).toMatch(/\/onboarding$/);
    expect((await first.agent.get("/api/v1/auth/me")).body.data.user.email).toBe(email);
    expect(sent[0]!.body).toContain("code_verifier=");

    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleSubject).toBe(`sub-new-${run}`);
    expect(user.emailVerifiedAt).not.toBeNull();

    // Same Google account, even if its email changed since.
    const again = await signInWithGoogle(claimsFor(`changed-${run}@gmail.test`, `sub-new-${run}`));
    expect((await again.agent.get("/api/v1/auth/me")).body.data.user.id).toBe(user.id);
  });

  it("links to an existing account with the same verified email and goes back to the page asked for", async () => {
    const email = `g-existing-${run}@daljir.test`;
    await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "Hodan", email, password: `Test-only-${run}` });
    const agent = request.agent(app);
    await agent.post("/api/v1/auth/login").send({ email, password: `Test-only-${run}` });
    await agent.post("/api/v1/businesses").send({
      name: `Hodan Google Shop ${run}`,
      type: "RETAIL",
      currency: "USD",
      branch: { name: "Main", code: "MAIN" },
      warehouse: { name: "Main", code: "WH1" },
    });

    const { callback } = await signInWithGoogle(claimsFor(email, `sub-existing-${run}`), "/inventory/products");
    expect(callback.headers.location).toMatch(/\/inventory\/products$/);
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user.googleSubject).toBe(`sub-existing-${run}`);
  });

  it("refuses tokens Google did not verify or that are not for this app, and a forged state", async () => {
    for (const bad of [
      claimsFor(`g-unverified-${run}@gmail.test`, `sub-unverified-${run}`, { email_verified: false }),
      claimsFor(`g-aud-${run}@gmail.test`, `sub-aud-${run}`, { aud: "someone-else" }),
      claimsFor(`g-iss-${run}@gmail.test`, `sub-iss-${run}`, { iss: "https://evil.test" }),
      claimsFor(`g-exp-${run}@gmail.test`, `sub-exp-${run}`, { exp: 1 }),
      (_nonce: string) => claimsFor(`g-nonce-${run}@gmail.test`, `sub-nonce-${run}`)("wrong-nonce"),
    ]) {
      const { agent, callback } = await signInWithGoogle(bad);
      expect(callback.headers.location).toMatch(/\/login\?error=google_failed$/);
      expect((await agent.get("/api/v1/auth/me")).status).toBe(401);
    }
    const forged = await request(app).get("/api/v1/auth/google/callback?code=abc&state=forged");
    expect(forged.headers.location).toMatch(/\/login\?error=google_failed$/);
    expect(await prisma.user.count({ where: { email: `g-unverified-${run}@gmail.test` } })).toBe(0);
  });

  it("never redirects to another site", async () => {
    const { callback } = await signInWithGoogle(
      claimsFor(`g-redirect-${run}@gmail.test`, `sub-redirect-${run}`),
      "//evil.test/x",
    );
    expect(callback.headers.location).not.toContain("evil.test");
  });
});

describe("Password reset email", () => {
  it("sends a link through Resend to an existing account, and nothing for an unknown address", async () => {
    const email = `pw-mail-${run}@daljir.test`;
    await request(app)
      .post("/api/v1/auth/register")
      .send({ fullName: "Farah", email, password: `Test-only-${run}` });

    expect((await request(app).post("/api/v1/auth/password/forgot").send({ email })).status).toBe(202);
    await vi.waitFor(() => expect(sent.some((item) => item.url.startsWith("https://api.resend.com/"))).toBe(true));
    const mail = JSON.parse(sent.find((item) => item.url.startsWith("https://api.resend.com/"))!.body) as {
      to: string[];
      from: string;
      html: string;
      text: string;
    };
    expect(mail.to).toEqual([email]);
    expect(mail.from).toBe(process.env.EMAIL_FROM);
    expect(mail.text).toMatch(/\/reset-password\?token=[\w-]{20,}/);
    expect(mail.html).toContain("Hi Farah");

    sent = [];
    expect(
      (
        await request(app)
          .post("/api/v1/auth/password/forgot")
          .send({ email: `nobody-${run}@daljir.test` })
      ).status,
    ).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sent).toHaveLength(0);
  });
});
