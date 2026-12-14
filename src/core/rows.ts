// Conversión entre el estado de la app y las filas de las tablas de Supabase,
// y cálculo de qué filas cambiaron entre dos estados.

import type { State } from './types.js';

export interface AccountRow {
  id: string; name: string; color: string; init_balance: number;
  visible: boolean; archived: boolean; position: number;
}
export interface CategoryRow {
  id: string; name: string; kind: 'in' | 'out'; parent: string | null; position: number;
}
export interface MovementRow {
  id: string; type: string; amount: number; date: string; acc: string; to_acc: string | null;
  descr: string; cat: string | null; rep: string; skip: string[]; prov: boolean;
  note: string | null; ext: string | null; series: string | null; bal: number | null;
}
export interface Rows {
  accounts: AccountRow[];
  categories: CategoryRow[];
  movements: MovementRow[];
}
export type Table = keyof Rows;
export const TABLES: Table[] = ['accounts', 'categories', 'movements'];

export function toRows(S: State): Rows {
  return {
    accounts: S.acc.map((a, i) => ({
      id: a.id, name: a.name, color: a.color, init_balance: a.init,
      visible: a.on !== false, archived: !!a.arch, position: i,
    })),
    categories: S.cat.map((c, i) => ({ id: c.id, name: c.name, kind: c.kind, parent: c.parent || null, position: i })),
    movements: S.mov.map((m) => ({
      id: m.id, type: m.type, amount: m.amount, date: m.date, acc: m.acc, to_acc: m.to || null,
      descr: m.desc, cat: m.cat || null, rep: m.rep || 'none', skip: m.skip || [], prov: !!m.prov,
      note: m.note || null, ext: m.ext || null, series: m.series || null,
      bal: m.type === 'adj' && typeof m.bal === 'number' ? m.bal : null,
    })),
  };
}

const byPosition = <T extends { position: number }>(a: T, b: T) => a.position - b.position;

export function fromRows(r: Rows): State {
  return {
    v: 2,
    acc: [...r.accounts].sort(byPosition).map((a) => ({
      id: a.id, name: a.name, color: a.color, init: Number(a.init_balance),
      on: a.visible, ...(a.archived ? { arch: true } : {}),
    })),
    cat: [...r.categories].sort(byPosition).map((c) => ({
      id: c.id, name: c.name, kind: c.kind, ...(c.parent ? { parent: c.parent } : {}),
    })),
    mov: r.movements.map((m) => ({
      id: m.id, type: m.type as State['mov'][number]['type'], amount: Number(m.amount),
      date: String(m.date).slice(0, 10), acc: m.acc, to: m.to_acc || '', desc: m.descr,
      cat: m.cat || '', rep: (m.rep || 'none') as State['mov'][number]['rep'], skip: m.skip || [],
      ...(m.prov ? { prov: true } : {}), ...(m.note ? { note: m.note } : {}),
      ...(m.ext ? { ext: m.ext } : {}), ...(m.series ? { series: m.series } : {}),
      ...(m.bal !== null && m.bal !== undefined ? { bal: Number(m.bal) } : {}),
    })),
  };
}

export interface TableDiff<T> { upsert: T[]; remove: string[] }
export type Diff = { [K in Table]: TableDiff<Rows[K][number]> };

/** Filas nuevas o modificadas, e ids eliminados, de `prev` a `next`. */
export function diffRows(prev: Rows, next: Rows): Diff {
  const one = <T extends { id: string }>(a: T[], b: T[]): TableDiff<T> => {
    const old = new Map(a.map((r) => [r.id, JSON.stringify(r)]));
    const ids = new Set(b.map((r) => r.id));
    return {
      upsert: b.filter((r) => old.get(r.id) !== JSON.stringify(r)),
      remove: a.filter((r) => !ids.has(r.id)).map((r) => r.id),
    };
  };
  return {
    accounts: one(prev.accounts, next.accounts),
    categories: one(prev.categories, next.categories),
    movements: one(prev.movements, next.movements),
  };
}

export const isEmptyDiff = (d: Diff): boolean =>
  TABLES.every((t) => !d[t].upsert.length && !d[t].remove.length);

export const emptyRows = (): Rows => ({ accounts: [], categories: [], movements: [] });
