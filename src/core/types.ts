// Modelo de datos de la app. Es el mismo que usó el prototipo, para que sus
// respaldos (JSON) se puedan restaurar tal cual.

export type MovType = 'in' | 'out' | 'tr' | 'adj';
export type Rep = 'none' | 'w' | '2w' | 'm';

export interface Account {
  id: string;
  name: string;
  color: string;
  /** Saldo antes del primer movimiento registrado. */
  init: number;
  /** Marcada para sumar en el saldo neto. */
  on: boolean;
  /** Archivada: oculta y fuera del saldo neto; sus movimientos se conservan. */
  arch?: boolean;
}

export interface Category {
  id: string;
  name: string;
  kind: 'in' | 'out';
  /** Si tiene padre, es subcategoría (un solo nivel). */
  parent?: string;
}

export interface Movement {
  id: string;
  type: MovType;
  /**
   * Siempre positivo, salvo en ajustes ('adj'), donde el signo indica si el
   * ajuste suma o resta al saldo.
   */
  amount: number;
  /** Fecha (YYYY-MM-DD). En series recurrentes, la primera ocurrencia. */
  date: string;
  acc: string;
  /** Cuenta destino, solo en transferencias. */
  to: string;
  desc: string;
  cat: string;
  rep: Rep;
  /** Ocurrencias de la serie que se omiten (movidas o eliminadas). */
  skip: string[];
  /** Por confirmar: aún no se sabe si se realizó. */
  prov?: boolean;
  note?: string;
  /** Id original del archivo importado, para no duplicar. */
  ext?: string;
  /** Serie de la que se separó esta ocurrencia. */
  series?: string;
  /**
   * Solo ajustes ('adj'): saldo real fijado al cierre de `date`. El monto del
   * ajuste se recalcula para que el saldo de ese día siempre sea este.
   */
  bal?: number;
}

export interface State {
  v: number;
  acc: Account[];
  cat: Category[];
  mov: Movement[];
}

export type Balances = Record<string, number>;

export const emptyState = (): State => ({ v: 2, acc: [], cat: [], mov: [] });
