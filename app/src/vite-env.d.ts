/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public Spotify client id (PKCE has no secret). Set in `.env.local`; see `.env.example`. */
  readonly VITE_SPOTIFY_CLIENT_ID?: string;
  /** Overrides the login redirect address. Defaults to this page's own address. */
  readonly VITE_SPOTIFY_REDIRECT_URI?: string;
}
