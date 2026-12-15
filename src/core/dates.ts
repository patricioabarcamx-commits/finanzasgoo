// Fechas como texto 'YYYY-MM-DD' en hora local. Nunca se usa toISOString,
// que convierte a UTC y puede cambiar el día.

export const pad = (n: number): string => String(n).padStart(2, '0');

export const ymd = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const parseYmd = (s: string): Date => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const addDays = (s: string, n: number): string => {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};

export const dayDiff = (a: string, b: string): number =>
  Math.round((parseYmd(b).getTime() - parseYmd(a).getTime()) / 864e5);

export const lastDayOfMonth = (y: number, m: number): number => new Date(y, m + 1, 0).getDate();

/** Días que faltan para la siguiente fecha de un ciclo (0 si `ds` cae en el ciclo). -1 si no hay ciclo válido. */
export function daysToCycle(ds: string, start: string, every: number): number {
  if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !(every >= 1)) return -1;
  const e = Math.round(every);
  const r = ((dayDiff(start, ds) % e) + e) % e;
  return r === 0 ? 0 : e - r;
}
