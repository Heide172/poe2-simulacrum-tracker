'use strict';

const crypto = require('crypto');
const http = require('http');

/**
 * GGG OAuth 2.0 — Authorization Code + PKCE for a public/native client
 * (HANDOFF: PoE2 account data is OAuth-only; see the poe2-apis memory).
 *
 *   authorize: https://www.pathofexile.com/oauth/authorize
 *   token:     https://www.pathofexile.com/oauth/token
 *   redirect:  http://127.0.0.1:8080/callback   (local redirect, required for public clients)
 *   scope:     account:characters               (view characters + inventories)
 *   refresh token lifetime: 7 days
 *
 * Requires a GGG-registered `client_id`. The pure helpers (PKCE, URL building,
 * response parsing) are unit-tested with the RFC 7636 vector; the flow
 * orchestration (localhost callback server, token POST) is thin and injectable.
 */

const AUTHORIZE_URL = 'https://www.pathofexile.com/oauth/authorize';
const TOKEN_URL = 'https://www.pathofexile.com/oauth/token';
const DEFAULT_REDIRECT = 'http://127.0.0.1:8080/callback';
const DEFAULT_SCOPE = 'account:characters';
const UA = 'poe2-sim-tracker/0.1';

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** PKCE code verifier: 43-char base64url of 32 random bytes. */
function generateVerifier() {
  return base64url(crypto.randomBytes(32));
}

/** PKCE S256 challenge = base64url(sha256(verifier)). */
function challengeFromVerifier(verifier) {
  return base64url(crypto.createHash('sha256').update(verifier).digest());
}

function randomState() {
  return base64url(crypto.randomBytes(16));
}

function buildAuthorizeUrl({ clientId, redirectUri = DEFAULT_REDIRECT, scope = DEFAULT_SCOPE, state, codeChallenge }) {
  const p = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    scope,
    state,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${AUTHORIZE_URL}?${p.toString()}`;
}

/** Extract { code, state, error } from a redirect URL string. */
function parseCallback(urlString) {
  const u = new URL(urlString);
  return {
    code: u.searchParams.get('code'),
    state: u.searchParams.get('state'),
    error: u.searchParams.get('error'),
    errorDescription: u.searchParams.get('error_description'),
  };
}

function tokenRequestBody({ clientId, code, redirectUri = DEFAULT_REDIRECT, codeVerifier, scope = DEFAULT_SCOPE }) {
  return new URLSearchParams({
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    scope,
    code_verifier: codeVerifier,
  }).toString();
}

function refreshRequestBody({ clientId, refreshToken }) {
  return new URLSearchParams({
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  }).toString();
}

/** Normalize a GGG token JSON response into our stored token shape (or null). */
function parseTokenResponse(json, now = Date.now()) {
  if (!json || !json.access_token) return null;
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || null,
    tokenType: json.token_type || 'Bearer',
    scope: json.scope || null,
    expiresAt: now + (Number(json.expires_in) || 0) * 1000,
  };
}

/** True if the token is missing or within `skewMs` of expiry. */
function isExpired(tok, now = Date.now(), skewMs = 60000) {
  return !tok || !tok.expiresAt || now >= tok.expiresAt - skewMs;
}

function portFromRedirect(redirectUri) {
  const u = new URL(redirectUri);
  return u.port ? Number(u.port) : 80;
}

// ----------------------------------------------------------- orchestration

async function postForm(url, body, fetchImpl) {
  const f = fetchImpl || globalThis.fetch;
  const res = await f(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA, Accept: 'application/json' },
    body,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  if (!res.ok) throw new Error(`token endpoint ${res.status}: ${text.slice(0, 200)}`);
  return json;
}

/** Exchange an authorization code for tokens. */
async function exchangeCode({ clientId, code, redirectUri = DEFAULT_REDIRECT, codeVerifier, fetchImpl }) {
  const json = await postForm(TOKEN_URL, tokenRequestBody({ clientId, code, redirectUri, codeVerifier }), fetchImpl);
  const tok = parseTokenResponse(json);
  if (!tok) throw new Error('no access_token in token response');
  return tok;
}

/** Refresh an access token using the refresh token. */
async function refresh({ clientId, refreshToken, fetchImpl }) {
  const json = await postForm(TOKEN_URL, refreshRequestBody({ clientId, refreshToken }), fetchImpl);
  const tok = parseTokenResponse(json);
  if (!tok) throw new Error('no access_token in refresh response');
  // GGG may not re-issue a refresh token; keep the existing one if absent.
  if (!tok.refreshToken) tok.refreshToken = refreshToken;
  return tok;
}

/**
 * Run the full interactive flow: spin a localhost server on the redirect port,
 * open the authorize URL (via the injected `openUrl`), wait for the redirect,
 * verify state, and exchange the code for tokens.
 * @param {object} o
 * @param {string} o.clientId
 * @param {(url:string)=>void} o.openUrl  opens the URL in the user's browser
 * @param {number} [o.timeoutMs]
 */
function runAuthFlow({ clientId, redirectUri = DEFAULT_REDIRECT, scope = DEFAULT_SCOPE, openUrl, fetchImpl, timeoutMs = 180000 }) {
  return new Promise((resolve, reject) => {
    const verifier = generateVerifier();
    const challenge = challengeFromVerifier(verifier);
    const state = randomState();
    const port = portFromRedirect(redirectUri);
    const path = new URL(redirectUri).pathname;

    let settled = false;
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url, redirectUri);
      if (reqUrl.pathname !== path) { res.writeHead(404).end(); return; }
      const cb = parseCallback(`${redirectUri}${reqUrl.search}`);
      const ok = cb.code && cb.state === state && !cb.error;
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html><meta charset=utf-8><body style="font:16px system-ui;background:#14110a;color:#c8aa56;text-align:center;padding-top:18vh">
        <h2>${ok ? 'PoE2 Sim Tracker connected ✓' : 'Connection failed'}</h2>
        <p>${ok ? 'You can close this tab and return to the overlay.' : (cb.errorDescription || cb.error || 'state mismatch or missing code')}</p></body>`);
      finish(() => {
        if (cb.error) return reject(new Error(`authorize error: ${cb.error}`));
        if (!cb.code) return reject(new Error('no code in callback'));
        if (cb.state !== state) return reject(new Error('OAuth state mismatch'));
        exchangeCode({ clientId, code: cb.code, redirectUri, codeVerifier: verifier, fetchImpl }).then(resolve, reject);
      });
    });

    function finish(after) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close(() => after && after());
    }

    const timer = setTimeout(() => finish(() => reject(new Error('OAuth timed out — no redirect received'))), timeoutMs);

    server.on('error', (e) => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    server.listen(port, '127.0.0.1', () => {
      const url = buildAuthorizeUrl({ clientId, redirectUri, scope, state, codeChallenge: challenge });
      if (openUrl) openUrl(url); else reject(new Error('no openUrl provided'));
    });
  });
}

module.exports = {
  AUTHORIZE_URL, TOKEN_URL, DEFAULT_REDIRECT, DEFAULT_SCOPE,
  base64url, generateVerifier, challengeFromVerifier, randomState,
  buildAuthorizeUrl, parseCallback, tokenRequestBody, refreshRequestBody,
  parseTokenResponse, isExpired, portFromRedirect,
  exchangeCode, refresh, runAuthFlow,
};
