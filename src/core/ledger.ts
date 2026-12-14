import { lastDayOfMonth, parseYmd, ymd } from './dates.js';
import type { Balances, Movement, State } from './types.js';

export const isRecurring = (m: Pick<Movement, 'rep'>): boolean => !!m.rep && m.rep !== 'none';

/**
 * Fechas (YYYY-MM-DD) en que ocurre un movimiento entre `from` y `to`, ambas
 * incluidas. En series mensuales, un día que no existe en el mes (31 en
 * febrero) cae en el último día de ese mes.
 */
export function occurrences(m: Movement, from: string, to: string): string[] {
  const out: string[] = [];
  if (m.date > to) return out;
  if (!isRecurring(m)) {
    if (m.date >= from) out.push(m.date);
    return out;
  }
  const start = parseYmd(m.date);
  const skip = m.skip && m.skip.length ? new Set(m.skip) : null;
  const add = (ds: string) => {
    if (ds >= from && !(skip && skip.has(ds))) out.push(ds);
  };
  if (m.rep === 'm') {
    const day = start.getDate();
    for (let i = 0; ; i++) {
      const y = start.getFullYear();
      const mo = start.getMonth() + i;
      const ds = ymd(new Date(y, mo, Math.min(day, lastDayOfMonth(y, mo))));
      if (ds > to) break;
      add(ds);
    }
    return out;
  }
  const step = m.rep === 'w' ? 7 : 14;
  for (const d = new Date(start); ; d.setDate(d.getDate() + step)) {
    const ds = ymd(d);
    if (ds > to) break;
    add(ds);
  }
  return out;
}

/** Aplica `k` veces el efecto de un movimiento sobre los saldos. */
export function applyEffect(m: Movement, b: Balances, k = 1): void {
  switch (m.type) {
    case 'in':
      if (m.acc in b) b[m.acc] += m.amount * k;
      break;
    case 'out':
      if (m.acc in b) b[m.acc] -= m.amount * k;
      break;
    case 'adj':
      if (m.acc in b) b[m.acc] += m.amount * k;
      break;
    case 'tr':
      if (m.acc in b) b[m.acc] -= m.amount * k;
      if (m.to in b) b[m.to] += m.amount * k;
      break;
  }
}

const roundCents = (b: Balances): Balances => {
  for (const k in b) b[k] = Math.round(b[k] * 100) / 100;
  return b;
};

/** Saldo de cada cuenta al cierre del día `to`. */
export function balancesAt(S: State, to: string, excludeId?: string): Balances {
  const b: Balances = {};
  for (const a of S.acc) b[a.id] = a.init;
  for (const m of S.mov) {
    if (m.id === excludeId) continue;
    const n = occurrences(m, '0000-01-01', to).length;
    if (n) applyEffect(m, b, n);
  }
  return roundCents(b);
}

/** Cuentas que suman en el saldo neto: marcadas y no archivadas. */
export const visibleAccounts = (S: State): Set<string> =>
  new Set(S.acc.filter((a) => a.on && !a.arch).map((a) => a.id));

export const totalOf = (b: Balances, ids: Iterable<string>): number => {
  let t = 0;
  for (const k of ids) t += b[k] || 0;
  return Math.round(t * 100) / 100;
};
