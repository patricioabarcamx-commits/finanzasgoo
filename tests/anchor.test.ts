import { describe, expect, it } from 'vitest';
import { balancesAt, settleAdjustments } from '../src/core/ledger';
import { fromRows, toRows } from '../src/core/rows';
import { normalizeState } from '../src/core/csv';
import type { Movement, State } from '../src/core/types';

const mv = (id: string, type: Movement['type'], amount: number, date: string, extra: Partial<Movement> = {}): Movement => ({
  id, type, amount, date, acc: 'b', to: '', desc: id, cat: '', rep: 'none', skip: [], ...extra,
});
const base = (mov: Movement[]): State => ({
  v: 2,
  acc: [{ id: 'b', name: 'BBVA', color: '#000', init: 1000, on: true }, { id: 'e', name: 'Efectivo', color: '#111', init: 0, on: true }],
  cat: [],
  mov,
});
const bal = (S: State, d: string, acc = 'b') => balancesAt(S, d)[acc];

describe('ajuste como saldo fijo', () => {
  it('convierte ajustes antiguos sin cambiar ningún saldo', () => {
    const S = base([mv('g1', 'out', 100, '2026-12-01'), mv('aj', 'adj', -50, '2026-12-10'), mv('g2', 'out', 20, '2026-12-12')]);
    const before = [bal(S, '2026-12-10'), bal(S, '2026-12-31')];
    expect(settleAdjustments(S)).toEqual(['aj']);
    expect(S.mov[1]).toMatchObject({ amount: -50, bal: 850 });
    expect([bal(S, '2026-12-10'), bal(S, '2026-12-31')]).toEqual(before);
    expect(settleAdjustments(S)).toEqual([]); // ya estable
  });

  it('capturar un gasto pasado cambia el ajuste, no el saldo de hoy (el caso del usuario)', () => {
    const S = base([mv('aj', 'adj', 0, '2026-12-14', { bal: 900 })]);
    settleAdjustments(S);
    expect(S.mov[0].amount).toBe(-100);
    S.mov.push(mv('olvidado', 'out', 60, '2026-11-20'));
    expect(settleAdjustments(S)).toEqual(['aj']);
    expect(S.mov[0].amount).toBe(-40);
    expect(bal(S, '2026-12-14')).toBe(900);
    expect(bal(S, '2026-11-30')).toBe(940); // el pasado sí refleja el gasto
    S.mov.push(mv('olvidado2', 'out', 40, '2026-12-14')); // mismo día: va antes del ajuste
    settleAdjustments(S);
    expect(S.mov[0].amount).toBe(0);
    expect(bal(S, '2026-12-14')).toBe(900);
  });

  it('los movimientos posteriores al ajuste sí afectan el saldo', () => {
    const S = base([mv('aj', 'adj', 0, '2026-12-14', { bal: 900 }), mv('g', 'out', 30, '2026-12-15')]);
    settleAdjustments(S);
    expect(S.mov[0].amount).toBe(-100);
    expect(bal(S, '2026-12-15')).toBe(870);
  });

  it('varios ajustes en cadena: cada uno fija su propio día', () => {
    const S = base([
      mv('a1', 'adj', 0, '2026-12-01', { bal: 500 }),
      mv('g', 'out', 100, '2026-12-05'),
      mv('a2', 'adj', 0, '2026-12-10', { bal: 450 }),
    ]);
    settleAdjustments(S);
    expect(S.mov.map((m) => m.amount)).toEqual([-500, 100, 50]);
    S.mov.push(mv('x', 'out', 10, '2026-12-03')); // entre los dos ajustes: solo cambia el segundo
    expect(settleAdjustments(S)).toEqual(['a2']);
    expect([bal(S, '2026-12-01'), bal(S, '2026-12-04'), bal(S, '2026-12-10')]).toEqual([500, 490, 450]);
    S.mov = S.mov.filter((m) => m.id !== 'a1'); // borrar el primero: el segundo absorbe
    settleAdjustments(S);
    expect(bal(S, '2026-12-01')).toBe(1000);
    expect(bal(S, '2026-12-10')).toBe(450);
  });

  it('transferencias, recurrentes, saldo inicial y otras cuentas', () => {
    const S = base([
      mv('t', 'tr', 200, '2026-12-02', { to: 'e' }),
      mv('r', 'out', 10, '2026-12-01', { rep: 'w' }), // 1, 8
      mv('aj', 'adj', 0, '2026-12-09', { bal: 700 }),
      mv('ae', 'adj', 0, '2026-12-09', { acc: 'e', bal: 150 }),
    ]);
    settleAdjustments(S);
    expect(S.mov[2].amount).toBe(-80); // 1000 - 200 - 20 = 780 → 700
    expect(S.mov[3].amount).toBe(-50); // 200 → 150
    S.acc[0].init = 1100;
    settleAdjustments(S);
    expect(S.mov[2].amount).toBe(-180);
    expect(bal(S, '2026-12-09')).toBe(700);
    expect(bal(S, '2026-12-09', 'e')).toBe(150);
  });

  it('dos ajustes el mismo día: el último (por id) define el saldo', () => {
    const S = base([mv('a', 'adj', 0, '2026-12-09', { bal: 800 }), mv('b2', 'adj', 0, '2026-12-09', { bal: 750 })]);
    settleAdjustments(S);
    expect(S.mov.map((m) => m.amount)).toEqual([-200, -50]);
    expect(bal(S, '2026-12-09')).toBe(750);
  });

  it('sin ajustes no hace nada; montos sin -0 ni decimales sueltos', () => {
    const S = base([mv('g', 'out', 0.1, '2026-12-01'), mv('g2', 'out', 0.2, '2026-12-01')]);
    expect(settleAdjustments(S)).toEqual([]);
    S.mov.push(mv('aj', 'adj', 0, '2026-12-02', { bal: 999.7 }));
    settleAdjustments(S);
    expect(Object.is(S.mov[2].amount, 0)).toBe(true);
  });

  it('el saldo fijado viaja a la base de datos y en respaldos', () => {
    const S = base([mv('aj', 'adj', -5, '2026-12-09', { bal: 995 }), mv('g', 'out', 5, '2026-12-01')]);
    const rows = toRows(S);
    expect(rows.movements.map((r) => r.bal)).toEqual([995, null]);
    expect(fromRows(rows)).toEqual(S);
    expect(normalizeState(JSON.parse(JSON.stringify(S))).mov[0].bal).toBe(995);
  });
});
