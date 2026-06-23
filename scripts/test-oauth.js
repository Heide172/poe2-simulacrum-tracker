'use strict';

const assert = require('assert');
const o = require('../src/ggg-oauth');

let n = 0;
const ok = (name, cond) => { n++; assert.ok(cond, name); console.log('  ok -', name); };

console.log('oauth: PKCE (RFC 7636 test vector)');
// RFC 7636 Appendix B: verifier -> S256 challenge.
const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
ok('S256 challenge matches RFC vector', o.challengeFromVerifier(RFC_VERIFIER) === RFC_CHALLENGE);

const v = o.generateVerifier();
ok('verifier is base64url, 43 chars', /^[A-Za-z0-9_-]{43}$/.test(v));
ok('verifier round-trips through challenge', /^[A-Za-z0-9_-]{43}$/.test(o.challengeFromVerifier(v)));
ok('verifiers are unique', o.generateVerifier() !== o.generateVerifier());

console.log('oauth: authorize URL');
const url = o.buildAuthorizeUrl({ clientId: 'poe2sim', state: 'xyz', codeChallenge: RFC_CHALLENGE });
const pu = new URL(url);
ok('authorize host/path', pu.origin + pu.pathname === o.AUTHORIZE_URL);
ok('has client_id', pu.searchParams.get('client_id') === 'poe2sim');
ok('response_type=code', pu.searchParams.get('response_type') === 'code');
ok('S256 method', pu.searchParams.get('code_challenge_method') === 'S256');
ok('default scope', pu.searchParams.get('scope') === 'account:characters');
ok('default redirect is localhost', pu.searchParams.get('redirect_uri') === o.DEFAULT_REDIRECT);

console.log('oauth: callback parsing');
const cb = o.parseCallback('http://127.0.0.1:8080/callback?code=ABC123&state=xyz');
ok('parses code + state', cb.code === 'ABC123' && cb.state === 'xyz' && !cb.error);
const cberr = o.parseCallback('http://127.0.0.1:8080/callback?error=access_denied&error_description=nope');
ok('parses error', cberr.error === 'access_denied' && cberr.errorDescription === 'nope');

console.log('oauth: token response parsing + expiry');
const tok = o.parseTokenResponse({ access_token: 'AT', refresh_token: 'RT', token_type: 'Bearer', expires_in: 3600, scope: 'account:characters' }, 1000);
ok('access/refresh captured', tok.accessToken === 'AT' && tok.refreshToken === 'RT');
ok('expiresAt computed', tok.expiresAt === 1000 + 3600 * 1000);
ok('null on missing access_token', o.parseTokenResponse({}) === null);
ok('fresh token not expired', o.isExpired(tok, 1000) === false);
ok('expired within skew', o.isExpired(tok, tok.expiresAt - 30000) === true); // 30s < 60s skew
ok('missing token is expired', o.isExpired(null) === true);

console.log('oauth: request bodies + port');
const body = new URLSearchParams(o.tokenRequestBody({ clientId: 'c', code: 'X', codeVerifier: 'V' }));
ok('token body grant_type', body.get('grant_type') === 'authorization_code' && body.get('code') === 'X' && body.get('code_verifier') === 'V');
const rbody = new URLSearchParams(o.refreshRequestBody({ clientId: 'c', refreshToken: 'R' }));
ok('refresh body', rbody.get('grant_type') === 'refresh_token' && rbody.get('refresh_token') === 'R');
ok('port parsed from redirect', o.portFromRedirect('http://127.0.0.1:8080/callback') === 8080);

console.log('oauth: exchangeCode + refresh with injected fetch');
(async () => {
  const fakeFetch = async (url, opts) => {
    const params = new URLSearchParams(opts.body);
    const grant = params.get('grant_type');
    const json = grant === 'refresh_token'
      ? { access_token: 'AT2', token_type: 'Bearer', expires_in: 3600 } // no new refresh token
      : { access_token: 'AT1', refresh_token: 'RT1', token_type: 'Bearer', expires_in: 3600 };
    return { ok: true, status: 200, text: async () => JSON.stringify(json) };
  };
  const t1 = await o.exchangeCode({ clientId: 'c', code: 'X', codeVerifier: 'V', fetchImpl: fakeFetch });
  ok('exchangeCode returns token', t1.accessToken === 'AT1' && t1.refreshToken === 'RT1');
  const t2 = await o.refresh({ clientId: 'c', refreshToken: 'RT1', fetchImpl: fakeFetch });
  ok('refresh keeps old refresh token when none returned', t2.accessToken === 'AT2' && t2.refreshToken === 'RT1');

  console.log(`\n${n} assertions passed.`);
})();
