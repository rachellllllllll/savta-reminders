import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startGoogleLogin, googleEmail } from '../lib/google.js';

const CLIENT = { clientId: 'client-1.apps.googleusercontent.com', clientSecret: 'secret', redirectUri: 'https://x.example/api/auth/google/callback' };

const idToken = (claims) => ['header', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'signature'].join('.');
const validClaims = (extra = {}) => ({
  iss: 'https://accounts.google.com', aud: CLIENT.clientId, exp: Math.floor(Date.now() / 1000) + 300, email: 'noa@gmail.com', email_verified: true, ...extra,
});

/** A fake token endpoint that records the request. */
function tokenEndpoint(response, status = 200) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: Object.fromEntries(new URLSearchParams(init.body)) });
    return { ok: status === 200, status, json: async () => response };
  };
  return { calls, fetchImpl };
}

test('google: the sign-in address carries the state and the PKCE challenge of the verifier', () => {
  const { url, state, verifier } = startGoogleLogin(CLIENT);
  const params = new URL(url).searchParams;
  assert.equal(params.get('client_id'), CLIENT.clientId);
  assert.equal(params.get('redirect_uri'), CLIENT.redirectUri);
  assert.equal(params.get('scope'), 'openid email');
  assert.equal(params.get('state'), state);
  assert.equal(params.get('code_challenge'), crypto.createHash('sha256').update(verifier).digest('base64url'));
  assert.notEqual(startGoogleLogin(CLIENT).state, state);
});

test('google: the code is exchanged for the verified e-mail', async () => {
  const { calls, fetchImpl } = tokenEndpoint({ id_token: idToken(validClaims()) });
  assert.equal(await googleEmail({ ...CLIENT, code: 'c', verifier: 'v', fetchImpl }), 'noa@gmail.com');
  assert.equal(calls[0].url, 'https://oauth2.googleapis.com/token');
  assert.deepEqual(calls[0].body, {
    code: 'c', client_id: CLIENT.clientId, client_secret: 'secret', redirect_uri: CLIENT.redirectUri, grant_type: 'authorization_code', code_verifier: 'v',
  });
});

test('google: an unverified e-mail gives null; a token for another app, expired, or a failed request throws', async () => {
  const call = (response, status) => googleEmail({ ...CLIENT, code: 'c', verifier: 'v', fetchImpl: tokenEndpoint(response, status).fetchImpl });
  assert.equal(await call({ id_token: idToken(validClaims({ email_verified: false })) }), null);
  await assert.rejects(call({ id_token: idToken(validClaims({ aud: 'other-app' })) }), /Unexpected/);
  await assert.rejects(call({ id_token: idToken(validClaims({ iss: 'https://evil.example' })) }), /Unexpected/);
  await assert.rejects(call({ id_token: idToken(validClaims({ exp: 1 })) }), /Unexpected/);
  await assert.rejects(call({}), /no ID token/);
  await assert.rejects(call({ error: 'invalid_client', error_description: 'Unauthorized' }, 401), /401 invalid_client – Unauthorized/);
});
