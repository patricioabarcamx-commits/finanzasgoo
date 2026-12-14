// Autocompletado: sugiere movimientos anteriores con una descripción
// parecida a la que se está escribiendo, para reutilizar su categoría,
// cuenta y monto.

import { normalize } from './csv.js';
import type { Movement, State } from './types.js';

export interface Suggestion {
  /** Descripción tal como se escribió la última vez. */
  desc: string;
  /** Veces que se ha usado esa descripción. */
  count: number;
  /** El movimiento más reciente con esa descripción (de él se copian los datos). */
  last: Movement;
}

const IGNORED = new Set(['', 'sin descripcion']);

/** Descripciones anteriores agrupadas (sin acentos ni mayúsculas). Excluye ajustes de saldo. */
export function descriptionIndex(S: State): Map<string, Suggestion> {
  const map = new Map<string, Suggestion>();
  for (const m of S.mov) {
    if (m.type === 'adj') continue;
    const k = normalize(m.desc ?? '').replace(/\s+/g, ' ');
    if (IGNORED.has(k)) continue;
    const s = map.get(k);
    if (!s) map.set(k, { desc: m.desc.trim(), count: 1, last: m });
    else {
      s.count++;
      if (m.date >= s.last.date) { s.last = m; s.desc = m.desc.trim(); }
    }
  }
  return map;
}

/**
 * Sugerencias para lo escrito: primero las que empiezan igual, luego las que
 * tienen una palabra que empieza igual, luego las que lo contienen. Dentro de
 * cada grupo, las más usadas y recientes primero.
 */
export function suggest(index: Map<string, Suggestion>, query: string, limit = 6): Suggestion[] {
  const q = normalize(query).replace(/\s+/g, ' ');
  if (!q) return [];
  const scored: [number, Suggestion][] = [];
  for (const [k, s] of index) {
    const rank = k.startsWith(q) ? 0 : (' ' + k).includes(' ' + q) ? 1 : k.includes(q) ? 2 : -1;
    if (rank >= 0) scored.push([rank, s]);
  }
  scored.sort(([ra, a], [rb, b]) => ra - rb || b.count - a.count || (a.last.date < b.last.date ? 1 : a.last.date > b.last.date ? -1 : 0));
  return scored.slice(0, limit).map(([, s]) => s);
}

/** La sugerencia cuya descripción es exactamente la escrita (sin acentos ni mayúsculas). */
export const exactMatch = (index: Map<string, Suggestion>, desc: string): Suggestion | undefined =>
  index.get(normalize(desc).replace(/\s+/g, ' '));
