import { isPlatformId, type PlatformId } from './platforms';

/** The one thing the app keeps between visits. */
export const PLATFORM_KEY = 'music-visual.platform';

type ReadStore = Pick<Storage, 'getItem'>;
type WriteStore = Pick<Storage, 'getItem' | 'setItem'>;

/** The stored platform, or null when nothing valid is stored or storage is unavailable. */
export function readPlatform(store: ReadStore | null): PlatformId | null {
  if (!store) return null;
  try {
    const raw = store.getItem(PLATFORM_KEY);
    return isPlatformId(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** True when the choice was saved. Blocked or full storage is not an error: the choice then lasts for the page only. */
export function writePlatform(store: WriteStore | null, platform: PlatformId): boolean {
  if (!store) return false;
  try {
    store.setItem(PLATFORM_KEY, platform);
    return true;
  } catch {
    return false;
  }
}

/** localStorage, or null where reading the property itself throws (some privacy modes). */
export function browserLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The visitor's platform: held in memory, saved when storage allows, shared by the dock and the Controls panel. */
export class PlatformPreference {
  private value: PlatformId | null;
  private readonly listeners = new Set<(p: PlatformId | null) => void>();

  constructor(private readonly store: WriteStore | null) {
    this.value = readPlatform(store);
  }

  get(): PlatformId | null {
    return this.value;
  }

  set(platform: PlatformId): void {
    if (platform === this.value) return;
    this.value = platform;
    writePlatform(this.store, platform);
    this.listeners.forEach((fn) => fn(platform));
  }

  onChange(fn: (p: PlatformId | null) => void): void {
    this.listeners.add(fn);
  }
}
