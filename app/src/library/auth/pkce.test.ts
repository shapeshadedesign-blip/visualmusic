import { describe, expect, it } from 'vitest';
import { base64Url, buildAuthorizeUrl, challengeS256, randomState, randomString, randomVerifier, VERIFIER_PATTERN, type CryptoLike } from './pkce';

const real = globalThis.crypto as unknown as CryptoLike;

/** A crypto whose "random" bytes come from a fixed list, repeated. */
function fixed(bytes: number[]): CryptoLike {
  let at = 0;
  return {
    getRandomValues(a) {
      for (let i = 0; i < a.length; i++) a[i] = bytes[at++ % bytes.length] as number;
      return a;
    },
    subtle: real.subtle,
  };
}

describe('S256 challenge', () => {
  it('matches the test vector in RFC 7636, appendix B', async () => {
    expect(await challengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk', real)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('refuses a verifier that is too short or has characters outside the unreserved set', async () => {
    await expect(challengeS256('short', real)).rejects.toThrow();
    await expect(challengeS256('a'.repeat(43) + ' ', real)).rejects.toThrow();
    await expect(challengeS256('a'.repeat(129), real)).rejects.toThrow();
  });
});

describe('base64Url', () => {
  it('uses - and _ and drops padding', () => {
    expect(base64Url(Uint8Array.from([0xfb, 0xff, 0xfe]))).toBe('-__-');
    expect(base64Url(Uint8Array.from([1]))).toBe('AQ');
    expect(base64Url(new Uint8Array(0))).toBe('');
  });
});

describe('random strings', () => {
  it('makes a verifier of 64 characters that the RFC accepts', () => {
    const v = randomVerifier(real);
    expect(v).toHaveLength(64);
    expect(VERIFIER_PATTERN.test(v)).toBe(true);
  });

  it('gives different verifiers and states on each call', () => {
    expect(randomVerifier(real)).not.toBe(randomVerifier(real));
    expect(randomState(real)).not.toBe(randomState(real));
    expect(randomState(real)).toHaveLength(32);
  });

  it('redraws bytes that would bias the choice (198 and above) instead of wrapping them', () => {
    // 255 and 198 are rejected; 0 maps to "A" and 65 to "~", the first and last characters of the alphabet.
    expect(randomString(fixed([255, 198, 0, 65]), 4)).toBe('A~A~');
  });
});

describe('authorisation URL', () => {
  const url = new URL(
    buildAuthorizeUrl({ authorizeUrl: 'https://accounts.spotify.com/authorize', clientId: 'abc123', redirectUri: 'http://127.0.0.1:5173/', scopes: ['user-top-read', 'user-read-recently-played'], state: 'st', challenge: 'ch' }),
  );

  it('asks for the code flow with the S256 method and carries no secret', () => {
    expect(url.origin + url.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe('ch');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.searchParams.get('client_id')).toBe('abc123');
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:5173/');
    expect(url.searchParams.get('scope')).toBe('user-top-read user-read-recently-played');
    expect([...url.searchParams.keys()].some((k) => /secret|verifier/.test(k))).toBe(false);
  });
});
