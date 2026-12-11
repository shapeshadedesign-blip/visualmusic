/**
 * PKCE (RFC 7636) with the S256 method, on Web Crypto. Nothing here keeps state: the verifier and `state` are
 * made, handed to the caller and forgotten. The crypto object is injected so tests can use fixed bytes.
 */

export interface CryptoLike {
  getRandomValues(array: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>;
  subtle: { digest(algorithm: string, data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> };
}

const UNRESERVED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
/** Largest multiple of the alphabet size below 256: bytes at or above it are redrawn, so no character is likelier than another. */
const ACCEPT_BELOW = 256 - (256 % UNRESERVED.length);

/** A code verifier is 43 to 128 characters from the unreserved set (RFC 7636, 4.1). */
export const VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;

/** Base64 without padding, with "-" and "_" for "+" and "/" (RFC 4648, section 5). */
export function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A random string of `length` characters from the unreserved set, drawn without modulo bias. */
export function randomString(c: CryptoLike, length: number): string {
  let out = '';
  while (out.length < length) {
    const bytes = c.getRandomValues(new Uint8Array(length * 2));
    for (const b of bytes) {
      if (b < ACCEPT_BELOW && out.length < length) out += UNRESERVED[b % UNRESERVED.length];
    }
  }
  return out;
}

/** 64 characters, which is 380 bits of randomness and inside the 43 to 128 the RFC allows. */
export function randomVerifier(c: CryptoLike): string {
  return randomString(c, 64);
}

/** The `state` value that ties a callback to the login that started it. */
export function randomState(c: CryptoLike): string {
  return randomString(c, 32);
}

/** BASE64URL(SHA-256(ASCII(verifier))). */
export async function challengeS256(verifier: string, c: CryptoLike): Promise<string> {
  if (!VERIFIER_PATTERN.test(verifier)) throw new Error('Invalid PKCE code verifier');
  const digest = await c.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

export interface AuthorizeParams {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
  state: string;
  challenge: string;
}

/** The authorisation request: code flow, S256 challenge, no secret anywhere. */
export function buildAuthorizeUrl(p: AuthorizeParams): string {
  const url = new URL(p.authorizeUrl);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', p.clientId);
  url.searchParams.set('redirect_uri', p.redirectUri);
  url.searchParams.set('scope', p.scopes.join(' '));
  url.searchParams.set('state', p.state);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('code_challenge', p.challenge);
  return url.toString();
}
