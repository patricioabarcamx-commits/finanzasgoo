import { beforeEach, describe, expect, it, vi } from 'vitest';
import { diffRows, emptyRows, fromRows, isEmptyDiff, toRows, type Diff, type Rows } from '../src/core/rows';
import type { State } from '../src/core/types';
import { Store, type Backend } from '../src/data/store';

const state = (): State => ({
  v: 2,
  acc: [{ id: 'a', name: 'Efectivo', color: '#000', init: 10, on: true }, { id: 'b', name: 'Vieja', color: '#111', init: 0, on: false, arch: true }],
  cat: [{ id: 'c', name: 'Comida', kind: 'out' }, { id: 'd', name: 'Café', kind: 'out', parent: 'c' }],
  mov: [{ id: 'm', type: 'out', amount: 5, date: '2026-01-01', acc: 'a', to: '', desc: 'Café', cat: 'd', rep: 'm', skip: ['2026-02-01'], prov: true, note: 'n' }],
});

describe('filas', () => {
  it('ida y vuelta sin perder datos', () => {
    expect(fromRows(toRows(state()))).toEqual(state());
  });

  it('el diff solo trae lo que cambió', () => {
    const a = toRows(state());
    const S = state();
    S.mov[0].amount = 6;
    S.acc.pop();
    S.mov.push({ ...S.mov[0], id: 'n' });
    const d = diffRows(a, toRows(S));
    expect(d.movements.upsert.map((r) => r.id)).toEqual(['m', 'n']);
    expect(d.accounts.remove).toEqual(['b']);
    expect(d.categories.upsert).toEqual([]);
    expect(isEmptyDiff(diffRows(a, toRows(state())))).toBe(true);
  });
});

// Backend falso en memoria, que además puede simular falta de conexión.
function memoryBackend() {
  let db: Rows = emptyRows();
  const b = {
    offline: false,
    pushes: 0,
    get db() { return db; },
    async pull() { if (b.offline) throw new Error('offline'); return structuredClone(db); },
    async push(d: Diff) {
      if (b.offline) throw new Error('offline');
      b.pushes++;
      for (const t of ['accounts', 'categories', 'movements'] as const) {
        const map = new Map<string, unknown>(db[t].map((r) => [r.id, r]));
        for (const r of d[t].upsert) map.set(r.id, r);
        for (const id of d[t].remove) map.delete(id);
        (db as unknown as Record<string, unknown[]>)[t] = [...map.values()];
      }
    },
  };
  return b satisfies Backend & object;
}

describe('Store', () => {
  beforeEach(() => {
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    });
    vi.useFakeTimers();
  });

  it('sube los cambios y otro dispositivo los recibe', async () => {
    const be = memoryBackend();
    const s1 = new Store('u1', be);
    await s1.start();
    s1.save(state());
    await vi.runAllTimersAsync();
    expect(fromRows(be.db).mov[0].desc).toBe('Café');

    localStorage.removeItem('fincal.cache.u1');
    localStorage.removeItem('fincal.synced.u1');
    const s2 = new Store('u1', be);
    expect((await s2.start())!.mov).toHaveLength(1);
  });

  it('sin conexión guarda en el dispositivo y sube al reconectar', async () => {
    const be = memoryBackend();
    const status: string[] = [];
    const s = new Store('u1', be, (x) => status.push(x));
    await s.start();
    be.offline = true;
    s.save(state());
    await vi.advanceTimersByTimeAsync(1000);
    expect(status.at(-1)).toBe('offline');
    expect(s.hasPending()).toBe(true);
    be.offline = false;
    await vi.advanceTimersByTimeAsync(25_000);
    expect(status.at(-1)).toBe('saved');
    expect(s.hasPending()).toBe(false);
    expect(be.db.movements).toHaveLength(1);
  });

  it('al abrir, sube primero lo pendiente y no lo pisa con la nube', async () => {
    const be = memoryBackend();
    const s = new Store('u1', be);
    await s.start();
    s.save(state());
    await vi.runAllTimersAsync();
    be.offline = true;
    const S = state();
    S.mov[0].desc = 'Cambiado sin conexión';
    s.save(S);
    await vi.advanceTimersByTimeAsync(1000);
    be.offline = false;
    const again = await new Store('u1', be).start();
    expect(again!.mov[0].desc).toBe('Cambiado sin conexión');
    expect(fromRows(be.db).mov[0].desc).toBe('Cambiado sin conexión');
  });
});
