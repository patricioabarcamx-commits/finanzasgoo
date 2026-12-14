import { describe, expect, it } from 'vitest';
import { balancesAt, occurrences, totalOf, visibleAccounts } from '../src/core/ledger';
import type { Movement, State } from '../src/core/types';

const mov = (p: Partial<Movement>): Movement => ({
  id: 'x', type: 'out', amount: 100, date: '2026-01-01', acc: 'a', to: '', desc: '', cat: '',
  rep: 'none', skip: [], ...p,
});

describe('occurrences', () => {
  it('un movimiento suelto ocurre solo en su fecha', () => {
    const m = mov({ date: '2026-03-05' });
    expect(occurrences(m, '2026-03-01', '2026-03-31')).toEqual(['2026-03-05']);
    expect(occurrences(m, '2026-04-01', '2026-04-30')).toEqual([]);
  });

  it('mensual el 31 cae en el último día de meses cortos', () => {
    const m = mov({ date: '2026-01-31', rep: 'm' });
    expect(occurrences(m, '2026-01-01', '2026-05-31')).toEqual([
      '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31',
    ]);
  });

  it('mensual respeta años bisiestos', () => {
    const m = mov({ date: '2027-12-30', rep: 'm' });
    expect(occurrences(m, '2028-02-01', '2028-02-29')).toEqual(['2028-02-29']);
  });

  it('semanal y quincenal; omite las fechas en skip', () => {
    expect(occurrences(mov({ date: '2026-01-01', rep: 'w', skip: ['2026-01-08'] }), '2026-01-01', '2026-01-22'))
      .toEqual(['2026-01-01', '2026-01-15', '2026-01-22']);
    expect(occurrences(mov({ date: '2026-01-01', rep: '2w' }), '2026-01-10', '2026-02-12'))
      .toEqual(['2026-01-15', '2026-01-29', '2026-02-12']);
  });
});

describe('balancesAt', () => {
  const S: State = {
    v: 2,
    acc: [
      { id: 'efe', name: 'Efectivo', color: '#000', init: 1000, on: true },
      { id: 'tdc', name: 'Tarjeta', color: '#000', init: -500, on: true },
      { id: 'old', name: 'Vieja', color: '#000', init: 300, on: true, arch: true },
    ],
    cat: [],
    mov: [
      mov({ id: '1', type: 'in', amount: 200, date: '2026-01-02', acc: 'efe' }),
      mov({ id: '2', type: 'out', amount: 50.1, date: '2026-01-03', acc: 'efe', rep: 'w' }),
      mov({ id: '3', type: 'tr', amount: 500, date: '2026-01-05', acc: 'efe', to: 'tdc' }),
      mov({ id: '4', type: 'adj', amount: -10.2, date: '2026-01-06', acc: 'efe' }),
    ],
  };

  it('suma ingresos, egresos recurrentes, transferencias y ajustes', () => {
    const b = balancesAt(S, '2026-01-10');
    // 1000 + 200 − 50.10×2 − 500 − 10.20
    expect(b.efe).toBe(589.6);
    expect(b.tdc).toBe(0);
    expect(balancesAt(S, '2026-01-01').efe).toBe(1000);
  });

  it('puede excluir un movimiento (para editar un ajuste)', () => {
    expect(balancesAt(S, '2026-01-10', '4').efe).toBe(599.8);
  });

  it('el saldo neto ignora cuentas archivadas y desmarcadas', () => {
    const b = balancesAt(S, '2026-01-10');
    expect([...visibleAccounts(S)]).toEqual(['efe', 'tdc']);
    expect(totalOf(b, visibleAccounts(S))).toBe(589.6);
  });
});
