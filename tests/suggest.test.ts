import { describe, expect, it } from 'vitest';
import { descriptionIndex, exactMatch, suggest } from '../src/core/suggest';
import type { Movement, State } from '../src/core/types';

const mv = (id: string, desc: string, date: string, extra: Partial<Movement> = {}): Movement => ({
  id, type: 'out', amount: 100, date, acc: 'a', to: '', desc, cat: 'c1', rep: 'none', skip: [], ...extra,
});

const S: State = {
  v: 2, acc: [], cat: [],
  mov: [
    mv('1', 'Oxxo', '2026-10-01', { cat: 'viejo' }),
    mv('2', 'OXXO ', '2026-12-01', { cat: 'hormiga', amount: 35 }),
    mv('3', 'oxxo', '2026-11-01'),
    mv('4', 'Gasolina Oxxo Gas', '2026-12-05'),
    mv('5', 'Box lunch', '2026-12-06'),
    mv('6', 'Netflix', '2026-12-02', { cat: 'sus', amount: 219 }),
    mv('7', 'Ajuste', '2026-12-02', { type: 'adj' }),
    mv('8', 'Sin descripción', '2026-12-02'),
  ],
};

describe('autocompletado', () => {
  const idx = descriptionIndex(S);

  it('agrupa sin importar mayúsculas y toma los datos del más reciente', () => {
    const [o] = suggest(idx, 'ox');
    expect(o.desc).toBe('OXXO');
    expect(o.count).toBe(3);
    expect(o.last).toMatchObject({ cat: 'hormiga', amount: 35 });
  });

  it('ordena: empieza igual, palabra que empieza igual, contiene', () => {
    expect(suggest(idx, 'ox').map((s) => s.desc)).toEqual(['OXXO', 'Gasolina Oxxo Gas', 'Box lunch']);
  });

  it('acentos, vacíos, ajustes y "Sin descripción" no cuentan', () => {
    expect(suggest(idx, 'NÉTF')[0].desc).toBe('Netflix');
    expect(suggest(idx, '  ')).toEqual([]);
    expect(suggest(idx, 'ajus')).toEqual([]);
    expect(suggest(idx, 'sin desc')).toEqual([]);
  });

  it('coincidencia exacta y límite', () => {
    expect(exactMatch(idx, 'netflix')?.last.cat).toBe('sus');
    expect(exactMatch(idx, 'net')).toBeUndefined();
    expect(suggest(idx, 'o', 2)).toHaveLength(2);
  });
});
