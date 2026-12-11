import { describe, expect, it } from 'vitest';
import { resolveSpotifyConfig, SPOTIFY_SCOPES, type PageLocation } from './config';

const ID = '0123456789abcdef0123456789abcdef';
const at = (origin: string): PageLocation => {
  const u = new URL(origin);
  return { origin: u.origin, protocol: u.protocol, hostname: u.hostname, port: u.port };
};

describe('resolveSpotifyConfig', () => {
  it('needs a client id', () => {
    expect(resolveSpotifyConfig({}, at('http://127.0.0.1:5173'), '/')).toEqual({ ok: false, reason: 'no-client-id' });
    expect(resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: 'bad id!' }, at('http://127.0.0.1:5173'), '/')).toEqual({ ok: false, reason: 'no-client-id' });
  });

  it('uses the page address as the redirect, and asks for read-only scopes only', () => {
    const r = resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID }, at('http://127.0.0.1:5173'), '/');
    expect(r).toEqual({ ok: true, config: { clientId: ID, redirectUri: 'http://127.0.0.1:5173/', scopes: SPOTIFY_SCOPES } });
    expect(SPOTIFY_SCOPES.every((s) => /^user-(top|read)/.test(s))).toBe(true);
  });

  it('keeps a base path on a hosted page', () => {
    const r = resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID }, at('https://example.org'), '/music/');
    expect(r.ok && r.config.redirectUri).toBe('https://example.org/music/');
  });

  it('turns localhost into 127.0.0.1, which Spotify accepts, and says where to open the page instead', () => {
    expect(resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID }, at('http://localhost:5173'), '/')).toEqual({ ok: false, reason: 'wrong-origin', open: 'http://127.0.0.1:5173/' });
  });

  it('refuses a redirect on another origin, since sessionStorage would not survive the trip', () => {
    const r = resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID, VITE_SPOTIFY_REDIRECT_URI: 'https://elsewhere.example/' }, at('http://127.0.0.1:5173'), '/');
    expect(r).toEqual({ ok: false, reason: 'wrong-origin', open: 'https://elsewhere.example/' });
  });

  it.each(['http://example.org/', 'http://localhost:5173/', 'javascript:alert(1)', 'not a url', 'https://user:pw@example.org/', 'https://example.org/#frag'])('refuses the redirect %s', (uri) => {
    const r = resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID, VITE_SPOTIFY_REDIRECT_URI: uri }, at('https://example.org'), '/');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['insecure-redirect', 'wrong-origin']).toContain(r.reason);
  });

  it('accepts plain http on a loopback address only', () => {
    expect(resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID }, at('http://127.0.0.1:8080'), '/').ok).toBe(true);
    expect(resolveSpotifyConfig({ VITE_SPOTIFY_CLIENT_ID: ID }, at('http://192.168.1.5:5173'), '/')).toEqual({ ok: false, reason: 'insecure-redirect' });
  });
});
