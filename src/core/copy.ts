// Copiar y pegar movimientos: cada copia es un movimiento nuevo, sin
// repetición, que conserva la distancia en días entre los copiados.

import { addDays, dayDiff } from './dates.js';
import type { Movement } from './types.js';

/** Un movimiento en una fecha concreta (en series, la ocurrencia copiada). */
export interface Clip { m: Movement; d: string }

/** Los ajustes de saldo (saldos fijos) no se copian. */
export const copyable = (m: Movement): boolean => m.type !== 'adj';

/**
 * Copias de `items` de modo que el más temprano caiga en `target` y los demás
 * conserven su distancia en días.
 */
export function pasteCopies(items: Clip[], target: string, newId: () => string): Movement[] {
  const ok = items.filter((c) => copyable(c.m));
  if (!ok.length) return [];
  const first = ok.reduce((a, c) => (c.d < a ? c.d : a), ok[0].d);
  return ok.map(({ m, d }) => {
    const { ext: _e, series: _s, bal: _b, ...rest } = m;
    return { ...rest, id: newId(), date: addDays(target, dayDiff(first, d)), rep: 'none', skip: [] };
  });
}
