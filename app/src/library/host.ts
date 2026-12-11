import type { CallbackOutcome, CallbackParams } from './auth/callback';
import type { LibraryRuntime, LoadOutcome, RuntimeDeps, StartOutcome } from './runtime';

/** sessionStorage, or null where even reading the property throws (some privacy modes). */
export function browserSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Stays in the main chunk and is tiny: it imports the login, Spotify and matching code (`./runtime`) the first time
 * anything is asked of it, the way ListenHost loads the album code. Nothing is fetched from Spotify before a click.
 */
export class LibraryHost {
  private pending: Promise<LibraryRuntime> | null = null;
  private loaded: LibraryRuntime | null = null;

  constructor(private readonly deps: RuntimeDeps) {}

  private runtime(): Promise<LibraryRuntime> {
    if (this.loaded) return Promise.resolve(this.loaded);
    this.pending ??= import('./runtime')
      .then(({ LibraryRuntime }) => {
        this.loaded = new LibraryRuntime(this.deps);
        return this.loaded;
      })
      .catch((err: unknown) => {
        // A failed chunk load can be tried again by the next click.
        this.pending = null;
        throw err;
      });
    return this.pending;
  }

  /** Whether a session exists, without loading anything. */
  signedIn(): boolean {
    return this.loaded?.signedIn() ?? false;
  }

  async startLogin(): Promise<StartOutcome> {
    return (await this.runtime()).startLogin();
  }

  async finishLogin(params: CallbackParams): Promise<CallbackOutcome> {
    return (await this.runtime()).finishLogin(params);
  }

  async loadSpotify(): Promise<LoadOutcome> {
    return (await this.runtime()).loadSpotify();
  }

  async loadPasted(text: string): Promise<LoadOutcome> {
    return (await this.runtime()).loadPasted(text);
  }

  logout(): void {
    this.loaded?.logout();
  }
}
