// Sign-in with Google (OpenID Connect, authorization code flow with PKCE) – only the verified e-mail is used.
import crypto from 'node:crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

const randomToken = () => crypto.randomBytes(32).toString('base64url');

/** A new sign-in: `state` and `verifier` are kept in a short-lived cookie until Google sends the user back. */
export function startGoogleLogin({ clientId, redirectUri }) {
  const state = randomToken();
  const verifier = randomToken();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state,
    code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account', // on a shared device, choose which account
  });
  return { url: `${AUTH_URL}?${params}`, state, verifier };
}

function jwtPayload(token) {
  const part = typeof token === 'string' ? token.split('.')[1] : null;
  if (!part) throw new Error('Google sent no ID token');
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/**
 * Exchanges the code for the ID token and returns its verified e-mail (null when the e-mail is not verified).
 * The token comes straight from Google over TLS, so its signature need not be checked (OpenID Connect Core 3.1.3.7).
 */
export async function googleEmail({ clientId, clientSecret, redirectUri, code, verifier, fetchImpl = fetch }) {
  const res = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    // e.g. invalid_client (wrong secret) or redirect_uri_mismatch – Google's answer holds no secrets
    const { error, error_description: description } = await res.json().catch(() => ({}));
    throw new Error(`Google token request failed: ${res.status} ${[error, description].filter(Boolean).join(' – ')}`.trim());
  }
  const claims = jwtPayload((await res.json()).id_token);
  if (!ISSUERS.has(claims.iss) || claims.aud !== clientId || !(claims.exp * 1000 > Date.now())) {
    throw new Error('Unexpected Google ID token');
  }
  return claims.email_verified === true && typeof claims.email === 'string' ? claims.email : null;
}
