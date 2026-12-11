import type { BootCallback, CallbackOutcome } from './auth/callback';
import type { LibraryRuntime, LoadOutcome, PlanOutcome, PlanRequest, PlanRow, PlaylistAccess, RuntimeDeps, StartOutcome, TracksOutcome } from './runtime';
import type { PublishOutcome } from './playlist/publish';
import type { Visibility } from './config';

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

  async startLogin(opts: { playlist?: Visibility } = {}): Promise<StartOutcome> {
    return (await this.runtime()).startLogin(opts);
  }

  /** Where the visitor stands for creating a playlist, without loading anything: signed out until the runtime exists. */
  playlistAccess(visibility: Visibility = 'private'): PlaylistAccess {
    return this.loaded?.playlistAccess(visibility) ?? 'signed-out';
  }

  async planPlaylist(selection: readonly number[], req: PlanRequest, library: ArrayLike<number> | null): Promise<PlanOutcome> {
    return (await this.runtime()).planPlaylist(selection, req, library);
  }

  async findTracks(rows: readonly PlanRow[], perAlbum: number, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<TracksOutcome> {
    return (await this.runtime()).findTracks(rows, perAlbum, onProgress, signal);
  }

  async createPlaylist(input: { name: string; isPublic: boolean; uris: readonly string[] }, signal?: AbortSignal): Promise<PublishOutcome | { status: 'failed'; reason: 'signed-out' }> {
    return (await this.runtime()).createPlaylist(input, signal);
  }

  async finishLogin(boot: BootCallback): Promise<CallbackOutcome> {
    return (await this.runtime()).finishLogin(boot);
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
