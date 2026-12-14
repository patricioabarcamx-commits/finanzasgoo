import type { Category, State } from './types.js';

export const COLORS = ['#039be5', '#33b679', '#8e24aa', '#f4511e', '#e67c73', '#f6bf26', '#3f51b5', '#616161'];

export const uid = (): string => {
  const c = globalThis.crypto;
  if (c && 'randomUUID' in c) return c.randomUUID().replace(/-/g, '').slice(0, 12);
  return Math.random().toString(36).slice(2, 14);
};

const TOPS: [string, string, 'in' | 'out'][] = [
  ['viv', 'Vivienda', 'out'], ['ser', 'Servicios', 'out'], ['sup', 'Supermercado', 'out'],
  ['com', 'Comida fuera', 'out'], ['tra', 'Transporte', 'out'], ['ent', 'Entretenimiento', 'out'],
  ['sus', 'Suscripciones', 'out'], ['reg', 'Regalos', 'out'], ['sal', 'Salud', 'out'],
  ['seg', 'Seguros', 'out'], ['otg', 'Otros gastos', 'out'],
  ['sue', 'Sueldo', 'in'], ['ven', 'Ventas', 'in'], ['oti', 'Otros ingresos', 'in'],
];
const SUBS: [string, string, string][] = [
  ['viv-ren', 'Renta', 'viv'], ['viv-man', 'Mantenimiento', 'viv'], ['ser-luz', 'Luz', 'ser'],
  ['ser-int', 'Internet y teléfono', 'ser'], ['ser-agu', 'Agua', 'ser'], ['com-res', 'Restaurantes', 'com'],
  ['com-caf', 'Café', 'com'], ['tra-gas', 'Gasolina', 'tra'], ['tra-app', 'Taxi y apps', 'tra'],
  ['tra-est', 'Estacionamiento', 'tra'], ['ent-cin', 'Cine', 'ent'], ['ent-sal', 'Salidas', 'ent'],
  ['sal-far', 'Farmacia', 'sal'], ['sal-con', 'Consultas', 'sal'],
];

/** Categorías iniciales para una cuenta nueva. */
export function defaultCategories(): Category[] {
  const cats: Category[] = TOPS.map(([id, name, kind]) => ({ id, name, kind }));
  for (const [id, name, parent] of SUBS) {
    const p = cats.find((c) => c.id === parent)!;
    cats.push({ id, name, kind: p.kind, parent });
  }
  return cats;
}

export const catById = (S: State, id: string | undefined): Category | undefined =>
  id ? S.cat.find((c) => c.id === id) : undefined;

/** "Transporte › Gasolina" para una subcategoría; el nombre, para una principal. */
export function categoryPath(S: State, id: string | undefined, sep = ' › '): string {
  const c = catById(S, id);
  if (!c) return '';
  const p = c.parent ? catById(S, c.parent) : undefined;
  return p ? p.name + sep + c.name : c.name;
}

/** Id de la categoría principal (la misma si ya lo es). */
export function topCategoryId(S: State, id: string | undefined): string {
  const c = catById(S, id);
  if (!c) return '';
  return c.parent && catById(S, c.parent) ? c.parent : c.id;
}
