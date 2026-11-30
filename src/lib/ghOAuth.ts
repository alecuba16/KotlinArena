// GitHub OAuth web flow with PKCE: the friendly login.
// https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
// The learner taps "Log in with GitHub", the browser opens GitHub, they approve,
// and GitHub sends them back to /callback where we exchange the code for a token.
// No client secret is involved: PKCE (S256) proves the request came from the same
// browser session that started it.
//
// The OAuth app registers exactly one callback URL (https://javaarena.app/callback).

import { ghClientId } from "./ghDevice";
import { SITE_URL } from "./site";

/** Where GitHub should send the learner back to.
 *
 * Always the public domain, never location.origin: the OAuth app registers exactly one
 * callback URL (https://javaarena.app/callback). */
export function oauthCallbackUrl(): string {
  // Production builds carry VITE_SITE_URL (https://javaarena.app). Local builds do
  // not: use the canonical domain anyway, because a localhost dev server can never
  // receive the redirect.
  return (import.meta.env.VITE_SITE_URL as string | undefined)?.trim()
    ? `${SITE_URL}/callback`
    : "https://javaarena.app/callback";
}

const AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
const VERIFIER_KEY = "kotlin-arena-gh-pkce";
const RETURN_KEY = "kotlin-arena-gh-return";

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: b64url(new Uint8Array(digest)) };
}

/** Starts the redirect flow: saves the verifier, then navigates to GitHub. */
export async function startOAuthLogin(): Promise<void> {
  const clientId = ghClientId();
  if (!clientId) throw new Error("No GitHub app id configured. Set it in the login panel first.");
  const { verifier, challenge } = await pkcePair();
  try {
    sessionStorage.setItem(VERIFIER_KEY, verifier);
    sessionStorage.setItem(RETURN_KEY, location.pathname + location.search + location.hash);
  } catch {
    /* private mode: PKCE cannot be stored, the redirect flow will refuse later */
  }
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", oauthCallbackUrl());
  url.searchParams.set("scope", "gist");
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  location.assign(url.toString());
}

export type OAuthResult =
  | { ok: true; token: string }
  | { ok: false; error: string };

/** Finishes the redirect flow with the ?code= GitHub appended. */
export async function finishOAuthLogin(code: string): Promise<OAuthResult> {
  const clientId = ghClientId();
  let verifier: string | null = null;
  try {
    verifier = sessionStorage.getItem(VERIFIER_KEY);
    sessionStorage.removeItem(VERIFIER_KEY);
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    return { ok: false, error: "The browser blocked the login state (private mode?). Use the device code or a token instead." };
  }
  if (!clientId) return { ok: false, error: "No GitHub app id configured anymore. Start the login again." };
  if (!verifier) return { ok: false, error: "This login was started in another tab or too long ago. Start it again." };
  const body = new URLSearchParams({
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: oauthCallbackUrl(),
  });
  const r = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!r.ok) return { ok: false, error: `GitHub could not finish the login (answered ${r.status}).` };
  const j = (await r.json()) as { access_token?: string; error?: string; error_description?: string };
  if (j.access_token) return { ok: true, token: j.access_token };
  return { ok: false, error: j.error_description || "GitHub refused the login. Start it again." };
}

/** Where to send the learner after the callback; "/" when nothing was saved. */
export function oauthReturnPath(): string {
  try {
    return sessionStorage.getItem(RETURN_KEY) || "/";
  } catch {
    return "/";
  }
}