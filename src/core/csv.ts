import { pad } from './dates.js';
import { COLORS, categoryPath, uid } from './categories.js';
import { isRecurring } from './ledger.js';
import type { Movement, MovType, State } from './types.js';

export const normalize = (x: string): string =>
  String(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Lee un CSV (coma o punto y coma, comillas, saltos de línea dentro de campos). */
export function parseCSV(text: string): string[][] {
  const t = text.replace(/^﻿/, '');
  const nl = t.indexOf('\n');
  const head = t.slice(0, nl < 0 ? t.length : nl);
  const dl = head.split(';').length > head.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') { f += '"'; i++; } else q = false;
      } else f += c;
    } else if (c === '"') q = true;
    else if (c === dl) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = '';
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

/** YYYY-MM-DD o DD/MM/YYYY (formato mexicano). */
export function parseDate(v: string): string {
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  return m ? `${m[3]}-${pad(+m[2])}-${pad(+m[1])}` : '';
}

/** "$1,234.50", "-20.00", "(15.00)", "12,5". */
export function parseAmount(v: string): number {
  let s = v.replace(/[$\s]/g, '');
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  if (/,\d{1,2}$/.test(s) && !/\./.test(s)) s = s.replace(',', '.');
  return parseFloat(s.replace(/,/g, ''));
}

const tidyCaps = (x: string): string =>
  x === x.toUpperCase() && x.length > 3 ? x.charAt(0) + x.slice(1).toLowerCase() : x;

/** Movimiento leído del archivo, con cuentas y categoría por nombre. */
export interface ImportItem extends Omit<Movement, 'id' | 'acc' | 'to' | 'cat'> {
  accName: string;
  toName?: string;
  path?: string[];
}

export interface ImportResult {
  items: ImportItem[];
  skipped: number;
  /** Transferencias que venían registradas desde las dos cuentas y se unieron. */
  mergedTransfers: number;
}

/**
 * Convierte las filas de un CSV (encabezado en la primera fila) en
 * movimientos. Reconoce las columnas del historial de MoneyWiz y nombres
 * comunes (fecha, importe/monto, concepto, categoria, tipo, cuenta, contracuenta).
 */
export function buildImport(rows: string[][]): ImportResult | { error: string } {
  if (rows.length < 2) return { error: 'El archivo no tiene filas.' };
  const H = rows[0].map(normalize);
  const col = (...names: string[]): number => {
    for (const n of names) { const i = H.indexOf(n); if (i >= 0) return i; }
    for (const n of names) { const i = H.findIndex((h) => h.startsWith(n)); if (i >= 0) return i; }
    return -1;
  };
  const C = {
    id: col('id'), date: col('fecha', 'date'), amount: col('importe', 'monto', 'amount', 'cantidad'),
    desc: col('concepto', 'descripcion', 'description', 'desc'), cat: col('categoria', 'category'),
    type: col('tipo', 'type'), acc: col('cuenta', 'account'), to: col('contracuenta', 'cuenta destino', 'to account'),
    note: col('nota', 'note', 'notas'), status: col('estado', 'status'), ref: col('referencia'),
  };
  if (C.date < 0 || C.amount < 0) return { error: 'No encontré columnas de fecha e importe en el encabezado.' };

  const items: ImportItem[] = [];
  const outgoing = new Map<string, number>();
  const incoming: [string, ImportItem][] = [];
  let skipped = 0;
  let mergedTransfers = 0;

  for (const row of rows.slice(1)) {
    const g = (i: number) => (i >= 0 ? (row[i] || '').trim() : '');
    const date = parseDate(g(C.date));
    const a = parseAmount(g(C.amount));
    if (!date || !isFinite(a) || a === 0) { skipped++; continue; }
    const tipo = normalize(g(C.type));
    let acc = g(C.acc);
    if (!acc && C.ref >= 0) {
      // Filas sin cuenta cuya referencia termina en el nombre de la cuenta.
      const last = g(C.ref).split(',').pop()!.trim();
      if (last && last.length < 30 && !/fila|\.csv|\.md/i.test(last)) acc = tidyCaps(last);
    }
    acc = acc || 'Sin cuenta';
    const base = {
      ext: g(C.id), desc: g(C.desc) || 'Sin descripción', date, note: g(C.note),
      prov: /provisional|por confirmar|pendiente/i.test(g(C.status)),
      rep: 'none' as const, skip: [] as string[],
    };
    const contra = g(C.to);
    if (tipo.startsWith('transfer') && contra) {
      // Cada transferencia puede venir dos veces (salida y entrada): se guarda
      // la salida y se descarta la entrada equivalente.
      const from = a < 0 ? acc : contra;
      const to = a < 0 ? contra : acc;
      const key = [date, Math.abs(a), normalize(from), normalize(to)].join('|');
      const item: ImportItem = { ...base, type: 'tr', amount: Math.abs(a), accName: from, toName: to };
      if (a < 0) { outgoing.set(key, (outgoing.get(key) || 0) + 1); items.push(item); }
      else incoming.push([key, item]);
      continue;
    }
    if (tipo.startsWith('ajuste')) { items.push({ ...base, type: 'adj', amount: a, accName: acc }); continue; }
    const type: MovType = a > 0 ? 'in' : 'out';
    let path = g(C.cat).split(/\s*[►›>]\s*/).map((x) => x.trim()).filter(Boolean);
    if (!path.length && g(C.type) && !['gasto', 'ingreso', 'sin clasificar', 'expense', 'income'].includes(tipo)) {
      path = [capitalize(g(C.type))];
    }
    items.push({ ...base, type, amount: Math.abs(a), accName: acc, path });
  }
  for (const [key, item] of incoming) {
    const n = outgoing.get(key) || 0;
    if (n > 0) { outgoing.set(key, n - 1); mergedTransfers++; } else items.push(item);
  }
  items.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  return { items, skipped, mergedTransfers };
}

/**
 * Agrega los movimientos importados al estado (o lo reemplaza), creando las
 * cuentas y categorías que falten. Omite los que ya se habían importado.
 * Devuelve un estado nuevo; no modifica el recibido.
 */
export function applyImport(S0: State, items: ImportItem[], mode: 'replace' | 'add'): { state: State; added: number } {
  const S: State = mode === 'replace' ? { v: 2, acc: [], cat: [], mov: [] } : structuredClone(S0);
  const existing = new Set(S.mov.map((m) => m.ext).filter(Boolean));
  const accountId = (name: string): string => {
    let a = S.acc.find((x) => normalize(x.name) === normalize(name));
    if (!a) {
      a = { id: uid(), name, color: COLORS[S.acc.length % COLORS.length], init: 0, on: true };
      S.acc.push(a);
    }
    return a.id;
  };
  const categoryId = (path: string[] | undefined, kind: 'in' | 'out'): string => {
    if (!path || !path.length) return '';
    let top = S.cat.find((c) => !c.parent && c.kind === kind && normalize(c.name) === normalize(path[0]));
    if (!top) { top = { id: uid(), name: path[0], kind }; S.cat.push(top); }
    if (path.length === 1) return top.id;
    const subName = path.slice(1).join(' › ');
    let sub = S.cat.find((c) => c.parent === top!.id && normalize(c.name) === normalize(subName));
    if (!sub) { sub = { id: uid(), name: subName, kind, parent: top.id }; S.cat.push(sub); }
    return sub.id;
  };
  let added = 0;
  for (const it of items) {
    if (it.ext && existing.has(it.ext)) continue;
    const { accName, toName, path, ...rest } = it;
    S.mov.push({
      ...rest,
      id: uid(),
      acc: accountId(accName),
      to: toName ? accountId(toName) : '',
      cat: it.type === 'in' || it.type === 'out' ? categoryId(path, it.type) : '',
    });
    added++;
  }
  return { state: S, added };
}

const TIPO: Record<MovType, string> = { in: 'ingreso', out: 'gasto', tr: 'transferencia interna', adj: 'ajuste de saldo' };

export const csvQuote = (v: unknown): string => {
  const s = String(v ?? '');
  return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

/** CSV con las mismas columnas que el historial de MoneyWiz; se puede volver a importar. */
export function exportCSV(S: State, rows: { m: Movement; d: string }[]): string {
  const head = ['id', 'fecha', 'importe_MXN', 'concepto', 'categoria', 'tipo', 'cuenta', 'contracuenta', 'estado', 'nota'];
  const name = (id: string) => S.acc.find((a) => a.id === id)?.name ?? '';
  const lines = rows.map(({ m, d }) => {
    const v = m.type === 'in' || m.type === 'adj' ? m.amount : -m.amount;
    return [
      isRecurring(m) ? `${m.ext || m.id}-${d}` : m.ext || m.id, d, v.toFixed(2), m.desc,
      categoryPath(S, m.cat, ' ► '), TIPO[m.type], name(m.acc), m.to ? name(m.to) : '',
      m.prov ? 'por confirmar' : '', m.note || '',
    ].map(csvQuote).join(',');
  });
  return [head.join(','), ...lines].join('\n');
}

/** Valida y normaliza un respaldo JSON (de la app o del prototipo). */
export function parseBackup(text: string): State | null {
  let B: unknown;
  try { B = JSON.parse(text.replace(/^﻿/, '')); } catch { return null; }
  const s = B as State;
  if (!(s && Array.isArray(s.acc) && Array.isArray(s.mov) && Array.isArray(s.cat))) return null;
  return normalizeState(s);
}

/** Completa campos que versiones anteriores no tenían. */
export function normalizeState(s: State): State {
  const S = structuredClone(s);
  S.v = Math.max(S.v || 0, 2);
  for (const a of S.acc) { a.init = Number(a.init) || 0; if (a.on === undefined) a.on = true; }
  for (const m of S.mov) {
    if (!Array.isArray(m.skip)) m.skip = [];
    if (m.cat === undefined || m.cat === null) m.cat = '';
    if (!m.to) m.to = '';
    if (!m.rep) m.rep = 'none';
    m.amount = Number(m.amount);
    if (m.bal !== undefined && m.bal !== null) m.bal = Number(m.bal); else delete m.bal;
  }
  return S;
}
