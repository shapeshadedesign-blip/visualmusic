import { describe, expect, it } from 'vitest';
import { handleCallback, NO_CALLBACK, PENDING_KEY, PENDING_TTL_MS, readCallback, savePending, stripCallbackParams, takeCallback, takePending, type CodeExchanger } from './callback';

function memoryStore(initial?: Record<string, string>) {
  const data = new Map(Object.entries(initial ?? {}));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const blocked = {
  getItem: (): string | null => {
    throw new DOMException('blocked', 'SecurityError');
  },
  setItem: (): void => {
    throw new DOMException('blocked', 'SecurityError');
  },
  removeItem: (): void => {
    throw new DOMException('blocked', 'SecurityError');
  },
};

describe('readCallback', () => {
  it('sees no callback in an ordinary query', () => {
    expect(readCallback('')).toEqual({ kind: 'none' });
    expect(readCallback('?debug&stress=1000')).toEqual({ kind: 'none' });
  });

  it('reads a code and its state', () => {
    expect(readCallback('?code=AQD_x-y.z~1&state=abc123')).toEqual({ kind: 'code', code: 'AQD_x-y.z~1', state: 'abc123' });
  });

  it('reads an error, such as the visitor pressing cancel', () => {
    expect(readCallback('?error=access_denied&state=abc')).toEqual({ kind: 'error', error: 'access_denied', description: null });
    expect(readCallback('?error=server_error&error_description=Oops')).toEqual({ kind: 'error', error: 'server_error', description: 'Oops' });
  });

  it.each([
    ['a code without state', '?code=abc'],
    ['a state without a code', '?state=abc'],
    ['a repeated code', '?code=a&code=b&state=s'],
    ['a repeated state', '?code=a&state=s&state=t'],
    ['both a code and an error', '?code=a&state=s&error=access_denied'],
    ['an error that is not a plain code', '?error=%3Cscript%3E'],
    ['a code with markup in it', '?code=%3Cimg%20src%3Dx%3E&state=s'],
    ['a code with a slash', '?code=a/b&state=s'],
    ['an enormous code', `?code=${'a'.repeat(3000)}&state=s`],
    ['an empty code', '?code=&state=s'],
  ])('treats %s as tampered', (_name, search) => {
    expect(readCallback(search)).toEqual({ kind: 'invalid' });
  });

  it('cuts a long error description', () => {
    const r = readCallback(`?error=server_error&error_description=${'x'.repeat(500)}`);
    expect(r.kind === 'error' && r.description?.length).toBe(200);
  });
});

describe('stripCallbackParams', () => {
  it('removes only the callback parameters and keeps path, other parameters and hash', () => {
    expect(stripCallbackParams('/app/', '?code=a&state=b&debug', '#x')).toBe('/app/?debug=#x');
    expect(stripCallbackParams('/', '?code=a&state=b', '')).toBe('/');
    expect(stripCallbackParams('/', '?error=access_denied&error_description=No&stress=500', '')).toBe('/?stress=500');
  });
});

describe('takeCallback', () => {
  const pending = { state: 'good-state', verifier: 'v'.repeat(64), startedAt: 1000 };
  const recorder = (state: unknown = null) => {
    const calls: unknown[][] = [];
    return { calls, history: { state, replaceState: (...a: unknown[]) => void calls.push(a) } };
  };

  it('reads the callback, rewrites the address without it (keeping history state) and takes the pending login', () => {
    const store = memoryStore();
    savePending(store, pending);
    const r = recorder({ n: 1 });
    const boot = takeCallback({ pathname: '/', search: '?code=abc&state=def&debug', hash: '' }, r.history, store, 2000);
    expect(boot).toEqual({ params: { kind: 'code', code: 'abc', state: 'def' }, pending: { status: 'ok', pending } });
    expect(r.calls).toEqual([[{ n: 1 }, '', '/?debug=']]);
    expect(store.data.has(PENDING_KEY)).toBe(false);
  });

  it('strips and spends everything even when the parameters are tampered with', () => {
    const store = memoryStore();
    savePending(store, pending);
    const r = recorder();
    expect(takeCallback({ pathname: '/', search: '?code=a&code=b&state=s', hash: '' }, r.history, store, 2000).params).toEqual({ kind: 'invalid' });
    expect(r.calls).toHaveLength(1);
    expect(r.calls[0]?.[2]).toBe('/');
    expect(store.data.has(PENDING_KEY)).toBe(false);
  });

  it('spends the pending login on an error callback too', () => {
    const store = memoryStore();
    savePending(store, pending);
    takeCallback({ pathname: '/', search: '?error=access_denied', hash: '' }, recorder().history, store, 2000);
    expect(store.data.has(PENDING_KEY)).toBe(false);
  });

  it('leaves the address and storage alone when there is no callback', () => {
    const store = memoryStore();
    savePending(store, pending);
    const r = recorder();
    expect(takeCallback({ pathname: '/', search: '?debug', hash: '' }, r.history, store, 2000)).toBe(NO_CALLBACK);
    expect(r.calls).toHaveLength(0);
    expect(store.data.has(PENDING_KEY)).toBe(true);
  });

  it('reports blocked storage and an expired login at boot', () => {
    expect(takeCallback({ pathname: '/', search: '?code=a&state=s', hash: '' }, recorder().history, blocked, 1).pending).toEqual({ status: 'blocked' });
    const store = memoryStore();
    savePending(store, pending);
    expect(takeCallback({ pathname: '/', search: '?code=a&state=s', hash: '' }, recorder().history, store, 1000 + PENDING_TTL_MS + 1).pending).toEqual({ status: 'expired' });
  });
});

describe('pending login', () => {
  const pending = { state: 's', verifier: 'v'.repeat(64), startedAt: 1000 };

  it('is saved and read back once, then gone', () => {
    const store = memoryStore();
    expect(savePending(store, pending)).toBe(true);
    expect(takePending(store, 2000)).toEqual({ status: 'ok', pending });
    expect(takePending(store, 2000)).toEqual({ status: 'missing' });
    expect(store.data.has(PENDING_KEY)).toBe(false);
  });

  it('holds only the verifier, state and start time', () => {
    const store = memoryStore();
    savePending(store, pending);
    expect(Object.keys(JSON.parse(store.data.get(PENDING_KEY) as string) as object).sort()).toEqual(['startedAt', 'state', 'verifier']);
  });

  it('is expired after ten minutes, and removed all the same', () => {
    const store = memoryStore();
    savePending(store, pending);
    expect(takePending(store, 1000 + PENDING_TTL_MS + 1)).toEqual({ status: 'expired' });
    expect(store.data.has(PENDING_KEY)).toBe(false);
  });

  it('reports blocked storage on save and on read, and with no storage at all', () => {
    expect(savePending(blocked, pending)).toBe(false);
    expect(savePending(null, pending)).toBe(false);
    expect(takePending(blocked, 1)).toEqual({ status: 'blocked' });
    expect(takePending(null, 1)).toEqual({ status: 'blocked' });
  });

  it('treats a corrupt entry as missing', () => {
    expect(takePending(memoryStore({ [PENDING_KEY]: '{nope' }), 1)).toEqual({ status: 'missing' });
    expect(takePending(memoryStore({ [PENDING_KEY]: '{"state":1}' }), 1)).toEqual({ status: 'missing' });
  });
});

describe('handleCallback', () => {
  const start = { state: 'good-state', verifier: 'v'.repeat(64), startedAt: 1000 };
  function setup(opts: { fail?: boolean } = {}) {
    const store = memoryStore();
    savePending(store, start);
    const exchanged: [string, string][] = [];
    const session: CodeExchanger = {
      exchangeCode: (code, verifier) => {
        exchanged.push([code, verifier]);
        return opts.fail ? Promise.reject(Object.assign(new Error('refused'), { kind: 'invalid-grant' })) : Promise.resolve();
      },
    };
    // What boot does: take the pending login before anything else.
    const run = (params: Parameters<typeof handleCallback>[0], now = 2000) => handleCallback(params, takePending(store, now), { session });
    return { store, exchanged, run, session };
  }

  it('does nothing when there is no callback', async () => {
    const t = setup();
    expect(await handleCallback({ kind: 'none' }, { status: 'missing' }, { session: t.session })).toEqual({ status: 'none' });
  });

  it('trades the code and verifier for tokens when state matches', async () => {
    const t = setup();
    expect(await t.run({ kind: 'code', code: 'c', state: 'good-state' })).toEqual({ status: 'signed-in' });
    expect(t.exchanged).toEqual([['c', start.verifier]]);
    expect(t.store.data.has(PENDING_KEY)).toBe(false);
  });

  it('refuses a state mismatch without contacting the provider', async () => {
    const t = setup();
    expect(await t.run({ kind: 'code', code: 'c', state: 'other-state' })).toEqual({ status: 'failed', reason: 'state-mismatch' });
    expect(t.exchanged).toHaveLength(0);
  });

  it('treats a state of a different length, or a prefix of the right one, as a mismatch', async () => {
    for (const state of ['good', 'good-state-and-more', '']) {
      expect(await setup().run({ kind: 'code', code: 'c', state })).toEqual({ status: 'failed', reason: 'state-mismatch' });
    }
  });

  it('reports access_denied as a cancelled login, not a failure', async () => {
    const t = setup();
    expect(await t.run({ kind: 'error', error: 'access_denied', description: null })).toEqual({ status: 'denied' });
    expect(t.exchanged).toHaveLength(0);
  });

  it('reports other provider errors with their code', async () => {
    expect(await setup().run({ kind: 'error', error: 'server_error', description: null })).toEqual({ status: 'failed', reason: 'provider-error', detail: 'server_error' });
  });

  it('rejects tampered parameters', async () => {
    expect(await setup().run({ kind: 'invalid' })).toEqual({ status: 'failed', reason: 'tampered' });
  });

  it('fails when no login was started in this tab, for example a callback link opened elsewhere', async () => {
    const t = setup();
    t.store.data.clear();
    expect(await t.run({ kind: 'code', code: 'c', state: 'good-state' })).toEqual({ status: 'failed', reason: 'no-pending' });
  });

  it('fails when the login took too long', async () => {
    expect(await setup().run({ kind: 'code', code: 'c', state: 'good-state' }, 1000 + PENDING_TTL_MS + 5)).toEqual({ status: 'failed', reason: 'expired' });
  });

  it('says so when storage is blocked, instead of guessing', async () => {
    const session: CodeExchanger = { exchangeCode: () => Promise.resolve() };
    const cb = { kind: 'code' as const, code: 'c', state: 's' };
    expect(await handleCallback(cb, takePending(blocked, 1), { session })).toEqual({ status: 'failed', reason: 'storage-blocked' });
    expect(await handleCallback(cb, takePending(null, 1), { session })).toEqual({ status: 'failed', reason: 'storage-blocked' });
  });

  it('reports a refused code exchange, with the reason kind and no tokens', async () => {
    expect(await setup({ fail: true }).run({ kind: 'code', code: 'c', state: 'good-state' })).toEqual({ status: 'failed', reason: 'exchange-failed', detail: 'invalid-grant' });
  });

  it('cannot be replayed: taking the pending login a second time finds nothing', async () => {
    const t = setup();
    const cb = { kind: 'code' as const, code: 'c', state: 'good-state' };
    expect((await t.run(cb)).status).toBe('signed-in');
    expect(await t.run(cb)).toEqual({ status: 'failed', reason: 'no-pending' });
  });
});
