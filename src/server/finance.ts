// Acciones que el conector de IA (Claude, ChatGPT) puede hacer sobre las
// finanzas del usuario. Cada una devuelve un texto breve en español: es lo
// que lee la IA, así que se cuida que sea corto para gastar pocos tokens.
//
// Reglas de seguridad:
// - Nunca inventa cuentas ni categorías: si no está claro, devuelve opciones.
// - Los movimientos creados aquí llevan un id que empieza con "ia" y la nota
//   "Registrado por IA"; solo esos se pueden borrar desde la IA.

import type { Backend } from '../data/backend.js';
import { categoryPath } from '../core/categories.js';
import { normalize } from '../core/csv.js';
import { descriptionIndex, exactMatch } from '../core/suggest.js';
import { lastDayOfMonth, pad } from '../core/dates.js';
import { balancesAt, occurrences, settleAdjustments, totalOf, visibleAccounts } from '../core/ledger.js';
import { diffRows, fromRows, toRows, type Rows } from '../core/rows.js';
import type { Account, Category, Movement, MovType, State } from '../core/types.js';

export const AI_NOTE = 'Registrado por IA';
export const AI_PREFIX = 'ia';

export interface Ctx {
  backend: Backend;
  /** Hoy (YYYY-MM-DD) en la zona horaria del usuario. */
  today: string;
  /** Genera ids nuevos; por omisión, ordenados por momento de creación. */
  newId?: () => string;
}

export class UserError extends Error {}

const TYPE_FROM: Record<string, MovType> = { gasto: 'out', ingreso: 'in', transferencia: 'tr', ajuste: 'adj' };
const TYPE_NAME: Record<MovType, string> = { out: 'Gasto', in: 'Ingreso', tr: 'Transferencia', adj: 'Ajuste' };

const money = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export const fmt = (n: number): string => money.format(n);

/** Id que empieza con "ia" y crece con el tiempo: el mayor es el más reciente. */
export const aiId = (): string =>
  AI_PREFIX + Date.now().toString(36).padStart(9, '0') + Math.random().toString(36).slice(2, 6).padEnd(4, '0');

export const isAiMovement = (m: Movement): boolean => m.id.startsWith(AI_PREFIX);

/** Estado actual, con los ajustes (saldos fijos) ya recalculados. */
async function load(ctx: Ctx): Promise<State> {
  return (await loadWithRows(ctx)).S;
}

async function loadWithRows(ctx: Ctx): Promise<{ S: State; rows: Rows }> {
  const rows = await ctx.backend.pull();
  const S = fromRows(rows);
  settleAdjustments(S);
  return { S, rows };
}

/** Guarda un cambio: el movimiento y cualquier ajuste que haya tenido que recalcularse. */
async function persist(ctx: Ctx, rows: Rows, S: State): Promise<void> {
  settleAdjustments(S);
  // Se compara contra lo leído, normalizado igual, para enviar solo lo que cambió.
  await ctx.backend.push(diffRows(toRows(fromRows(rows)), toRows(S)));
}

export function checkDate(d: string | undefined, fallback: string): string {
  if (!d) return fallback;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > lastDayOfMonth(+m[1], +m[2] - 1)) {
    throw new UserError(`Fecha no válida: "${d}". Usa el formato AAAA-MM-DD.`);
  }
  return d.trim();
}

// ---------------------------------------------------------------------------
// Búsqueda tolerante de cuentas y categorías

const key = (s: string): string => normalize(s).replace(/[›►>/|]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Busca un elemento por nombre: primero coincidencia exacta, luego que el
 * nombre contenga lo escrito, luego que contenga todas las palabras.
 * Devuelve el elemento si hay uno solo; si no, los candidatos.
 */
export function findOne<T>(items: T[], names: (x: T) => string[], query: string): { hit?: T; options: T[] } {
  const q = key(query);
  if (!q) return { options: [] };
  const words = q.split(' ');
  const tests: ((n: string) => boolean)[] = [
    (n) => n === q,
    (n) => n.includes(q),
    (n) => words.every((w) => n.includes(w)),
  ];
  for (const t of tests) {
    const found = items.filter((x) => names(x).some((n) => t(key(n))));
    if (found.length === 1) return { hit: found[0], options: found };
    if (found.length > 1) return { options: found };
  }
  return { options: [] };
}

const activeAccounts = (S: State): Account[] => S.acc.filter((a) => !a.arch);

function resolveAccount(S: State, query: string | undefined, label: string): Account {
  const list = activeAccounts(S);
  const names = list.map((a) => a.name).join(', ');
  if (!query?.trim()) throw new UserError(`Falta la ${label}. Pregunta al usuario cuál usar: ${names}.`);
  const { hit, options } = findOne(list, (a) => [a.name], query);
  if (hit) return hit;
  if (options.length) {
    throw new UserError(`"${query}" puede ser varias cuentas: ${options.map((a) => a.name).join(', ')}. Pregunta al usuario cuál.`);
  }
  throw new UserError(`No existe la cuenta "${query}". Cuentas: ${names}. Pregunta al usuario cuál usar; no la inventes.`);
}

function resolveCategory(S: State, query: string, kind: 'in' | 'out'): Category {
  const list = S.cat.filter((c) => c.kind === kind);
  const { hit, options } = findOne(list, (c) => [c.name, categoryPath(S, c.id)], query);
  if (hit) return hit;
  const show = (cs: Category[]) => cs.slice(0, 60).map((c) => categoryPath(S, c.id)).join('; ');
  if (options.length) throw new UserError(`"${query}" coincide con varias categorías: ${show(options)}. Elige una o pregunta al usuario.`);
  throw new UserError(
    `No existe la categoría "${query}". Categorías de ${kind === 'out' ? 'gasto' : 'ingreso'}: ${show(list)}. ` +
      'Elige la más adecuada, o regístralo sin categoría.',
  );
}

const accName = (S: State, id: string): string => S.acc.find((a) => a.id === id)?.name ?? '(cuenta borrada)';

function describe(S: State, m: Movement, date = m.date): string {
  const where = m.type === 'tr' ? `${accName(S, m.acc)} → ${accName(S, m.to)}` : accName(S, m.acc);
  const cat = m.type === 'adj' && typeof m.bal === 'number' ? ` · saldo fijado ${fmt(m.bal)}` : m.cat ? ` · ${categoryPath(S, m.cat)}` : '';
  const flags = (m.prov ? ' · por confirmar' : '') + (isAiMovement(m) ? ` · IA id=${m.id}` : '');
  return `${date} · ${TYPE_NAME[m.type]} ${fmt(m.amount)} · ${m.desc || '(sin descripción)'} · ${where}${cat}${flags}`;
}

// ---------------------------------------------------------------------------
// Acciones

export async function listAccountsAndCategories(ctx: Ctx): Promise<string> {
  const S = await load(ctx);
  const net = visibleAccounts(S);
  const acc = activeAccounts(S).map((a) => a.name + (net.has(a.id) ? '' : ' (no suma al neto)'));
  const group = (kind: 'in' | 'out') =>
    S.cat
      .filter((c) => c.kind === kind && !c.parent)
      .map((c) => {
        const subs = S.cat.filter((s) => s.parent === c.id).map((s) => s.name);
        return subs.length ? `${c.name} (${subs.join(', ')})` : c.name;
      })
      .join('; ');
  return [
    `Hoy: ${ctx.today}`,
    `Cuentas: ${acc.join(', ') || 'ninguna'}`,
    `Categorías de gasto: ${group('out') || 'ninguna'}`,
    `Categorías de ingreso: ${group('in') || 'ninguna'}`,
  ].join('\n');
}

export interface NewMovement {
  tipo: 'gasto' | 'ingreso' | 'transferencia';
  monto: number;
  descripcion?: string;
  cuenta?: string;
  cuenta_destino?: string;
  categoria?: string;
  fecha?: string;
  por_confirmar?: boolean;
  aunque_se_repita?: boolean;
}

export async function addMovement(ctx: Ctx, input: NewMovement): Promise<string> {
  const type = TYPE_FROM[input.tipo];
  if (!type || type === 'adj') throw new UserError('El tipo debe ser gasto, ingreso o transferencia.');
  const amount = Math.round(Math.abs(Number(input.monto)) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) throw new UserError('El monto debe ser mayor que cero.');
  const date = checkDate(input.fecha, ctx.today);

  const { S, rows } = await loadWithRows(ctx);
  if (!activeAccounts(S).length) throw new UserError('El usuario aún no tiene cuentas. Debe crearlas en la app.');
  const acc = resolveAccount(S, input.cuenta, type === 'tr' ? 'cuenta de origen' : 'cuenta');
  let to = '';
  let cat = '';
  if (type === 'tr') {
    to = resolveAccount(S, input.cuenta_destino, 'cuenta destino').id;
    if (to === acc.id) throw new UserError('La cuenta de origen y la de destino son la misma.');
  } else if (input.categoria?.trim()) {
    cat = resolveCategory(S, input.categoria, type === 'in' ? 'in' : 'out').id;
  } else if (input.descripcion?.trim()) {
    // Sin categoría: se usa la de movimientos anteriores con la misma descripción.
    const prev = exactMatch(descriptionIndex(S), input.descripcion)?.last;
    if (prev && prev.type === type && S.cat.some((c) => c.id === prev.cat)) cat = prev.cat;
  }
  const desc = (input.descripcion?.trim() || (cat ? categoryPath(S, cat) : TYPE_NAME[type])).slice(0, 200);

  const m: Movement = {
    id: (ctx.newId ?? aiId)(),
    type, amount, date, acc: acc.id, to, desc, cat, rep: 'none', skip: [],
    ...(input.por_confirmar ? { prov: true } : {}),
    note: AI_NOTE,
  };

  if (!input.aunque_se_repita) {
    const twin = S.mov.find(
      (x) => isAiMovement(x) && x.date === date && x.type === type && x.amount === amount && x.acc === acc.id && normalize(x.desc) === normalize(desc),
    );
    if (twin) {
      throw new UserError(
        `Ya existe uno igual registrado por IA: ${describe(S, twin)}. No se registró otra vez. ` +
          'Si el usuario confirma que es un movimiento distinto, repite con aunque_se_repita=true.',
      );
    }
  }

  S.mov.push(m);
  await persist(ctx, rows, S);
  const at = date > ctx.today ? date : ctx.today;
  const b = balancesAt(S, at);
  const bal = (id: string) => `${accName(S, id)} ${fmt(b[id] ?? 0)}`;
  const when = date > ctx.today ? `al ${at} (proyectado)` : 'hoy';
  return `Registrado: ${describe(S, m)}\nSaldo ${when}: ${bal(acc.id)}${to ? `; ${bal(to)}` : ''}`;
}

export async function balances(ctx: Ctx, fecha?: string): Promise<string> {
  const date = checkDate(fecha, ctx.today);
  const S = await load(ctx);
  const b = balancesAt(S, date);
  const net = visibleAccounts(S);
  const lines = activeAccounts(S).map((a) => `${a.name}: ${fmt(b[a.id])}${net.has(a.id) ? '' : ' (no suma al neto)'}`);
  const label = date === ctx.today ? 'hoy' : date > ctx.today ? `${date} (proyectado con los movimientos programados)` : date;
  return [`Saldos al cierre de ${label}:`, ...lines, `Saldo neto: ${fmt(totalOf(b, net))}`].join('\n');
}

export interface Search {
  desde?: string;
  hasta?: string;
  texto?: string;
  categoria?: string;
  cuenta?: string;
  tipo?: 'gasto' | 'ingreso' | 'transferencia' | 'ajuste';
  limite?: number;
}

export async function searchMovements(ctx: Ctx, q: Search): Promise<string> {
  const [y, mo] = ctx.today.split('-').map(Number);
  const from = checkDate(q.desde, `${y}-${pad(mo)}-01`);
  const to = checkDate(q.hasta, `${y}-${pad(mo)}-${pad(lastDayOfMonth(y, mo - 1))}`);
  if (from > to) throw new UserError('"desde" es posterior a "hasta".');
  const limit = Math.min(Math.max(Math.trunc(q.limite ?? 25), 1), 200);

  const S = await load(ctx);
  const type = q.tipo ? TYPE_FROM[q.tipo] : undefined;
  const acc = q.cuenta?.trim() ? resolveAccount(S, q.cuenta, 'cuenta') : undefined;
  let cats: Set<string> | undefined;
  if (q.categoria?.trim()) {
    const { hit, options } = findOne(S.cat, (c) => [c.name, categoryPath(S, c.id)], q.categoria);
    const chosen = hit ? [hit] : options;
    if (!chosen.length) throw new UserError(`No existe la categoría "${q.categoria}". Usa ver_cuentas_y_categorias para ver las que hay.`);
    cats = new Set(chosen.flatMap((c) => [c.id, ...S.cat.filter((s) => s.parent === c.id).map((s) => s.id)]));
  }
  const text = q.texto?.trim() ? normalize(q.texto) : '';

  const rows: { m: Movement; d: string }[] = [];
  for (const m of S.mov) {
    if (type && m.type !== type) continue;
    if (acc && m.acc !== acc.id && m.to !== acc.id) continue;
    if (cats && !cats.has(m.cat)) continue;
    if (text && !normalize(`${m.desc} ${m.note ?? ''} ${categoryPath(S, m.cat)}`).includes(text)) continue;
    for (const d of occurrences(m, from, to)) rows.push({ m, d });
  }
  rows.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));

  let inc = 0;
  let out = 0;
  for (const { m } of rows) {
    if (m.type === 'in') inc += m.amount;
    else if (m.type === 'out') out += m.amount;
  }
  const head =
    `${rows.length} movimiento(s) del ${from} al ${to}. Ingresos ${fmt(inc)}, gastos ${fmt(out)}` +
    ' (sin contar transferencias ni ajustes).';
  const more = rows.length > limit ? `\n… y ${rows.length - limit} más (sube "limite" o acota la búsqueda).` : '';
  return [head, ...rows.slice(0, limit).map(({ m, d }) => describe(S, m, d))].join('\n') + more;
}

export async function deleteAiMovement(ctx: Ctx, id?: string): Promise<string> {
  const { S, rows } = await loadWithRows(ctx);
  const mine = S.mov.filter(isAiMovement);
  let m: Movement | undefined;
  if (id?.trim()) {
    m = S.mov.find((x) => x.id === id.trim());
    if (!m) throw new UserError(`No hay ningún movimiento con id ${id}.`);
    if (!isAiMovement(m)) throw new UserError('Ese movimiento no lo registró la IA; el usuario debe borrarlo desde la app.');
  } else {
    m = mine.sort((a, b) => (a.id < b.id ? 1 : -1))[0];
    if (!m) throw new UserError('No hay movimientos registrados por IA.');
  }
  const text = `Borrado: ${describe(S, m)}`;
  S.mov = S.mov.filter((x) => x !== m);
  await persist(ctx, rows, S);
  return text;
}

/** Hoy (YYYY-MM-DD) en una zona horaria, p. ej. America/Mexico_City. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
