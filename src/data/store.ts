// Guarda el estado en este dispositivo y lo sincroniza con la nube.
//
// Cada cambio se guarda primero en localStorage (funciona sin conexión) y
// después se envía a Supabase solo lo que cambió: se compara el estado actual
// con la última versión confirmada por el servidor. Si no hay conexión, se
// reintenta y los cambios no se pierden.

import { diffRows, emptyRows, fromRows, isEmptyDiff, toRows, type Diff, type Rows } from '../core/rows';
import type { State } from '../core/types';
import { normalizeState } from '../core/csv';

export interface Backend {
  pull(): Promise<Rows>;
  push(diff: Diff): Promise<void>;
}

export type SyncStatus = 'local' | 'saving' | 'saved' | 'offline';

const RETRY_MS = 20_000;

export class Store {
  private cacheKey: string;
  private syncedKey: string;
  private synced: Rows | null;
  private current: State | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private syncing = false;
  private again = false;

  constructor(
    scope: string,
    private backend: Backend | null,
    private onStatus: (s: SyncStatus) => void = () => {},
  ) {
    this.cacheKey = `fincal.cache.${scope}`;
    this.syncedKey = `fincal.synced.${scope}`;
    this.synced = read<Rows>(this.syncedKey);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.schedule(0));
    }
  }

  /** Estado inicial: el de la nube si se puede, si no el guardado en este dispositivo. */
  async start(): Promise<State | null> {
    const local = read<State>(this.cacheKey);
    this.current = local ? normalizeState(local) : null;
    if (!this.backend) {
      this.onStatus('local');
      return this.current;
    }
    try {
      // Primero se suben los cambios que quedaron pendientes sin conexión.
      if (this.current && this.hasPending()) await this.backend.push(this.pendingDiff());
      const remote = await this.backend.pull();
      this.setSynced(remote);
      this.current = fromRows(remote);
      write(this.cacheKey, this.current);
      this.onStatus('saved');
    } catch {
      this.onStatus('offline');
      this.schedule(RETRY_MS);
    }
    return this.current;
  }

  /** Guarda un nuevo estado y programa su envío a la nube. */
  save(S: State): void {
    this.current = S;
    write(this.cacheKey, S);
    if (this.backend) this.schedule(600);
  }

  /** Trae cambios hechos en otro dispositivo. Devuelve el estado nuevo, o null si no hay. */
  async refresh(): Promise<State | null> {
    if (!this.backend || this.syncing || this.hasPending()) return null;
    try {
      const remote = await this.backend.pull();
      if (this.hasPending() || this.syncing) return null;
      if (this.synced && isEmptyDiff(diffRows(this.synced, remote))) return null;
      this.setSynced(remote);
      this.current = fromRows(remote);
      write(this.cacheKey, this.current);
      this.onStatus('saved');
      return this.current;
    } catch {
      return null;
    }
  }

  hasPending(): boolean {
    return !!this.current && !isEmptyDiff(this.pendingDiff());
  }

  private pendingDiff(): Diff {
    return diffRows(this.synced ?? emptyRows(), toRows(this.current!));
  }

  private setSynced(r: Rows) {
    this.synced = r;
    write(this.syncedKey, r);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), ms);
  }

  private async sync(): Promise<void> {
    if (!this.backend || !this.current) return;
    if (this.syncing) { this.again = true; return; }
    const rows = toRows(this.current);
    const diff = diffRows(this.synced ?? emptyRows(), rows);
    if (isEmptyDiff(diff)) { this.onStatus('saved'); return; }
    this.syncing = true;
    this.onStatus('saving');
    try {
      await this.backend.push(diff);
      this.setSynced(rows);
      this.onStatus('saved');
    } catch {
      this.onStatus('offline');
      this.schedule(RETRY_MS);
    } finally {
      this.syncing = false;
      if (this.again) { this.again = false; this.schedule(0); }
    }
  }
}

function read<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* Almacenamiento lleno o bloqueado: la nube sigue siendo la copia principal. */
  }
}
