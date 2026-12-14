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

const r2 = (n: number): number => Math.round(n * 100) / 100 || 0;
const byDateId = (a: Movement, b: Movement): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Ajuste que funciona como saldo fijo (los recurrentes, si existieran, no). */
export const isAnchor = (m: Movement): boolean => m.type === 'adj' && !isRecurring(m);

/**
 * Ajustes como saldo fijo: cada ajuste guarda el saldo real de su cuenta al
 * cierre de su fecha (`bal`) y su monto se recalcula para llegar a él. Así,
 * agregar o borrar movimientos anteriores cambia el monto del ajuste, no el
 * saldo de ese día ni los posteriores.
 *
 * Ajustes antiguos sin `bal` se convierten conservando su monto actual (los
 * saldos no cambian). Modifica `S` y devuelve los ids de los ajustes que
 * cambiaron. En un mismo día, el ajuste va después de los demás movimientos.
 */
export function settleAdjustments(S: State): string[] {
  const anchors = S.mov.filter(isAnchor).sort(byDateId);
  if (!anchors.length) return [];
  const until = anchors[anchors.length - 1].date;

  // Cambios de saldo por cuenta (sin ajustes fijos), hasta el último ajuste.
  const ev = new Map<string, [string, number][]>();
  const add = (acc: string, d: string, v: number) => {
    let l = ev.get(acc);
    if (!l) ev.set(acc, (l = []));
    l.push([d, v]);
  };
  for (const m of S.mov) {
    if (isAnchor(m)) continue;
    for (const d of occurrences(m, '0000-01-01', until)) {
      if (m.type === 'tr') { add(m.acc, d, -m.amount); add(m.to, d, m.amount); }
      else add(m.acc, d, m.type === 'out' ? -m.amount : m.amount);
    }
  }
  for (const l of ev.values()) l.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const cur = new Map<string, { i: number; bal: number }>();
  const changed: string[] = [];
  for (const a of anchors) {
    let c = cur.get(a.acc);
    if (!c) cur.set(a.acc, (c = { i: 0, bal: S.acc.find((x) => x.id === a.acc)?.init ?? 0 }));
    const l = ev.get(a.acc) ?? [];
    while (c.i < l.length && l[c.i][0] <= a.date) c.bal += l[c.i++][1];
    const base = r2(c.bal);
    let touched = false;
    if (typeof a.bal !== 'number' || !Number.isFinite(a.bal)) {
      a.bal = r2(base + (Number(a.amount) || 0));
      touched = true;
    }
    const amount = r2(a.bal - base);
    if (amount !== a.amount) { a.amount = amount; touched = true; }
    if (touched) changed.push(a.id);
    c.bal = a.bal;
  }
  return changed;
}
