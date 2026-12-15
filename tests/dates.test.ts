import { describe, expect, it } from 'vitest';
import { daysToCycle } from '../src/core/dates';

describe('ciclo de guardias', () => {
  const g = (d: string) => daysToCycle(d, '2026-07-15', 4);
  it('cada 4 días desde el 15 de julio, en ambos sentidos y cruzando meses/años', () => {
    expect(['2026-07-15', '2026-07-19', '2026-07-31', '2026-08-04', '2026-12-14', '2026-12-18', '2027-01-03', '2026-07-11'].map(g)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(g('2026-12-15')).toBe(3);
    expect(g('2026-12-17')).toBe(1);
    expect(g('2026-07-14')).toBe(1);
  });
  it('sin fecha o ciclo inválido no marca nada', () => {
    expect(daysToCycle('2026-12-15', '', 4)).toBe(-1);
    expect(daysToCycle('2026-12-15', '2026-07-15', 0)).toBe(-1);
    expect(daysToCycle('2026-12-15', '2026-07-15', NaN)).toBe(-1);
  });
  it('cruza el cambio de horario sin desfasarse', () => {
    expect(daysToCycle('2027-04-04', '2027-03-01', 1)).toBe(0);
    expect(daysToCycle('2027-11-08', '2027-10-01', 3)).toBe(((38 % 3) ? 3 - (38 % 3) : 0));
  });
});
