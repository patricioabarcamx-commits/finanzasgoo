import { describe, expect, it } from 'vitest';
import { pasteCopies } from '../src/core/copy';
import type { Movement } from '../src/core/types';

const mv = (id: string, extra: Partial<Movement> = {}): Movement => ({
  id, type: 'out', amount: 10, date: '2026-12-01', acc: 'a', to: '', desc: id, cat: 'c', rep: 'none', skip: [], ...extra,
});
let n = 0;
const id = () => 'n' + ++n;

describe('copiar y pegar', () => {
  it('una copia cae en el día elegido y es independiente', () => {
    const r = pasteCopies([{ m: mv('a', { rep: 'm', skip: ['2026-11-01'], series: 's', ext: 'x', prov: true }), d: '2026-12-01' }], '2026-12-18', id);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ date: '2026-12-18', rep: 'none', skip: [], amount: 10, prov: true, cat: 'c' });
    expect(r[0]).not.toHaveProperty('series');
    expect(r[0]).not.toHaveProperty('ext');
    expect(r[0].id).not.toBe('a');
  });

  it('varios conservan la distancia entre días, cruzando de mes', () => {
    const r = pasteCopies([{ m: mv('b'), d: '2026-12-05' }, { m: mv('a'), d: '2026-12-03' }, { m: mv('c'), d: '2026-12-03' }], '2026-12-30', id);
    expect(r.map((x) => [x.desc, x.date])).toEqual([['b', '2027-01-01'], ['a', '2026-12-30'], ['c', '2026-12-30']]);
  });

  it('una ocurrencia de una serie se copia con la fecha de esa ocurrencia; los ajustes no se copian', () => {
    const r = pasteCopies([{ m: mv('serie', { rep: 'w', date: '2026-11-03' }), d: '2026-12-08' }, { m: mv('aj', { type: 'adj', bal: 5 }), d: '2026-12-01' }], '2026-12-10', id);
    expect(r.map((x) => [x.desc, x.date])).toEqual([['serie', '2026-12-10']]);
    expect(pasteCopies([{ m: mv('aj', { type: 'adj' }), d: '2026-12-01' }], '2026-12-10', id)).toEqual([]);
  });
});
