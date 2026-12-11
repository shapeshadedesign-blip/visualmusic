/**
 * The way back from the login page. Kept small and free of crypto, because main.ts reads it on every page load
 * and strips the parameters before anything else runs; the rest of the login code loads only when needed.
 *
 * What may sit in sessionStorage across the redirect is the PKCE verifier and `state`, nothing else. Tokens never.
 */

/** Result of reading the URL. Anything that is not clearly one of the three outcomes is "invalid". */
export type CallbackParams =
  | { kind: 'none' }
  | { kind: 'code'; code: string; state: string }
  | { kind: 'error'; error: string; description: string | null }
  | { kind: 'invalid' };

const PARAM_NAMES = ['code', 'state', 'error', 'error_description'] as const;
/** Authorisation codes and state values are URL-safe text; anything else, or anything huge, is not from the provider. */
const TOKENISH = /^[A-Za-z0-9\-._~]{1,2048}$/;
const ERROR_CODE = /^[a-z_]{1,64}$/;

function single(q: URLSearchParams, name: string): string | null | 'many' {
  const all = q.getAll(name);
  if (all.length === 0) return null;
  return all.length === 1 ? (all[0] as string) : 'many';
}

/** Reads `?code=&state=` or `?error=` from a query string. Repeated, malformed or contradictory parameters are "invalid". */
export function readCallback(search: string): CallbackParams {
  const q = new URLSearchParams(search);
  const [code, state, error, description] = PARAM_NAMES.map((n) => single(q, n));
  if (code === null && state === null && error === null && description === null) return { kind: 'none' };
  if (code === 'many' || state === 'many' || error === 'many' || description === 'many') return { kind: 'invalid' };
  if (error !== null) {
    if (code !== null || !ERROR_CODE.test(error as string)) return { kind: 'invalid' };
    return { kind: 'error', error: error as string, description: description === null ? null : (description as string).slice(0, 200) };
  }
  if (code === null || state === null || !TOKENISH.test(code as string) || !TOKENISH.test(state as string)) return { kind: 'invalid' };
  return { kind: 'code', code: code as string, state: state as string };
}

/** The same address with the callback parameters removed and everything else kept. */
export function stripCallbackParams(pathname: string, search: string, hash: string): string {
  const q = new URLSearchParams(search);
  for (const n of PARAM_NAMES) q.delete(n);
  const rest = q.toString();
  return `${pathname}${rest === '' ? '' : `?${rest}`}${hash}`;
}

export interface LocationLike {
  pathname: string;
  search: string;
  hash: string;
}

export interface HistoryLike {
  state: unknown;
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

/** What boot found: the callback parameters and, when there are any, the pending login they answer (already removed from storage). */
export interface BootCallback {
  params: CallbackParams;
  pending: PendingRead;
}

export const NO_CALLBACK: BootCallback = { params: { kind: 'none' }, pending: { status: 'missing' } };

/**
 * Called first at boot, synchronously. Reads the callback, removes the parameters from the address bar and history, and
 * takes the pending login out of storage, all before any await. So a code cannot be copied from the URL, bookmarked or
 * sent in a Referer header, and the verifier is gone from storage even if the map never loads (stress mode, a failed
 * bundle). With no callback in the address nothing is touched; an abandoned login (the visitor pressed Back) is left
 * to its ten-minute limit and the end of the tab.
 */
export function takeCallback(loc: LocationLike, history: HistoryLike, store: PendingStore | null, now: number): BootCallback {
  const params = readCallback(loc.search);
  if (params.kind === 'none') return NO_CALLBACK;
  history.replaceState(history.state, '', stripCallbackParams(loc.pathname, loc.search, loc.hash));
  return { params, pending: takePending(store, now) };
}

/* ---------- the verifier and state that cross the redirect ---------- */

export const PENDING_KEY = 'visual-music.auth-pending';
/** A login must finish within this long of starting. */
export const PENDING_TTL_MS = 10 * 60 * 1000;

export interface Pending {
  state: string;
  verifier: string;
  startedAt: number;
}

type PendingStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** False when storage is blocked or full: the login must then not start, because it could never finish. */
export function savePending(store: PendingStore | null, pending: Pending): boolean {
  if (!store) return false;
  try {
    store.setItem(PENDING_KEY, JSON.stringify(pending));
    return store.getItem(PENDING_KEY) !== null;
  } catch {
    return false;
  }
}

export type PendingRead = { status: 'ok'; pending: Pending } | { status: 'blocked' } | { status: 'missing' } | { status: 'expired' };

/** Reads and removes the pending login, so a callback can be used once. */
export function takePending(store: PendingStore | null, now: number): PendingRead {
  if (!store) return { status: 'blocked' };
  let raw: string | null;
  try {
    raw = store.getItem(PENDING_KEY);
    if (raw !== null) store.removeItem(PENDING_KEY);
  } catch {
    return { status: 'blocked' };
  }
  if (raw === null) return { status: 'missing' };
  try {
    const p = JSON.parse(raw) as Partial<Pending> | null;
    if (!p || typeof p.state !== 'string' || typeof p.verifier !== 'string' || typeof p.startedAt !== 'number') return { status: 'missing' };
    if (now - p.startedAt > PENDING_TTL_MS || p.startedAt > now + 60_000) return { status: 'expired' };
    return { status: 'ok', pending: { state: p.state, verifier: p.verifier, startedAt: p.startedAt } };
  } catch {
    return { status: 'missing' };
  }
}

/** Compares without stopping at the first difference. */
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export type CallbackFailure = 'tampered' | 'state-mismatch' | 'no-pending' | 'expired' | 'storage-blocked' | 'provider-error' | 'exchange-failed';

export type CallbackOutcome =
  | { status: 'none' }
  | { status: 'signed-in' }
  /** The visitor pressed cancel on the login page. Not an error. */
  | { status: 'denied' }
  | { status: 'failed'; reason: CallbackFailure; detail?: string };

/** Only what handleCallback needs of a session. */
export interface CodeExchanger {
  exchangeCode(code: string, verifier: string): Promise<void>;
}

export interface CallbackDeps {
  session: CodeExchanger;
}

/**
 * Finishes a login: checks `state` against the pending login taken at boot, then trades the code and verifier for tokens.
 * The pending login was spent when it was taken, so a callback can be used once.
 */
export async function handleCallback(params: CallbackParams, read: PendingRead, deps: CallbackDeps): Promise<CallbackOutcome> {
  if (params.kind === 'none') return { status: 'none' };
  if (params.kind === 'invalid') return { status: 'failed', reason: 'tampered' };
  if (params.kind === 'error') {
    return params.error === 'access_denied' ? { status: 'denied' } : { status: 'failed', reason: 'provider-error', detail: params.error };
  }
  if (read.status === 'blocked') return { status: 'failed', reason: 'storage-blocked' };
  if (read.status === 'expired') return { status: 'failed', reason: 'expired' };
  if (read.status === 'missing') return { status: 'failed', reason: 'no-pending' };
  if (!sameText(params.state, read.pending.state)) return { status: 'failed', reason: 'state-mismatch' };
  try {
    await deps.session.exchangeCode(params.code, read.pending.verifier);
    return { status: 'signed-in' };
  } catch (err) {
    return { status: 'failed', reason: 'exchange-failed', detail: err instanceof Error && 'kind' in err ? String((err as { kind: unknown }).kind) : undefined };
  }
}
