import type { SessionPayload } from "@daljir/types";
import { api } from "./api";

export function getSession() {
  return api<SessionPayload>("/auth/me");
}

export function login(email: string, password: string) {
  return api<SessionPayload>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function register(input: {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  invitationToken?: string;
}) {
  return api<SessionPayload>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Joins the business behind an invitation link with the account that is signed in. */
export function acceptInvitation(token: string) {
  return api<SessionPayload>("/auth/invitations/accept", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export function switchBusiness(businessId: string) {
  return api<SessionPayload>("/auth/switch-business", { method: "POST", body: JSON.stringify({ businessId }) });
}

export function forgotPassword(email: string) {
  return api<{ ok: true }>("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email }) });
}

export function resetPassword(token: string, password: string) {
  return api<{ ok: true }>("/auth/password/reset", { method: "POST", body: JSON.stringify({ token, password }) });
}

export function logout() {
  return api<{ ok: true }>("/auth/logout", { method: "POST" });
}

export type AuthProviders = { google: boolean; passwordReset: boolean };

/** Which sign-in options the platform has switched on. */
export function getAuthProviders() {
  return api<AuthProviders>("/auth/providers");
}

/** A full-page link: Google sign-in leaves the site and comes back to the API's callback. */
export function googleSignInUrl(options: { next?: string | null; invite?: string | null } = {}) {
  const params = new URLSearchParams();
  if (options.next) params.set("next", options.next);
  if (options.invite) params.set("invite", options.invite);
  const query = params.toString();
  return `/api/v1/auth/google/start${query ? `?${query}` : ""}`;
}
