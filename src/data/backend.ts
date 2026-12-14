// Lectura y escritura de las tablas en Supabase. Lo usan la app (con la
// sesión del usuario) y el conector de IA (con la llave secreta del servidor).

import type { SupabaseClient } from '@supabase/supabase-js';
import { TABLES, type Diff, type Rows, type Table } from '../core/rows.js';

export interface Backend {
  pull(): Promise<Rows>;
  push(diff: Diff): Promise<void>;
}

const COLUMNS: Record<Table, string> = {
  accounts: 'id,name,color,init_balance,visible,archived,position',
  categories: 'id,name,kind,parent,position',
  movements: 'id,type,amount,date,acc,to_acc,descr,cat,rep,skip,prov,note,ext,series,bal',
};

const PAGE = 1000;
const CHUNK = 500;

export function supabaseBackend(client: SupabaseClient, userId: string): Backend {
  return {
    async pull(): Promise<Rows> {
      const out = {} as Rows;
      for (const t of TABLES) {
        const all: unknown[] = [];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await client
            .from(t).select(COLUMNS[t]).eq('user_id', userId).order('id').range(from, from + PAGE - 1);
          if (error) throw error;
          all.push(...(data ?? []));
          if (!data || data.length < PAGE) break;
        }
        (out as Record<Table, unknown[]>)[t] = all;
      }
      return out;
    },

    async push(diff: Diff): Promise<void> {
      // Altas y cambios: cuentas y categorías antes que movimientos.
      for (const t of TABLES) {
        const rows = diff[t].upsert.map((r) => ({ ...r, user_id: userId }));
        for (let i = 0; i < rows.length; i += CHUNK) {
          const { error } = await client.from(t).upsert(rows.slice(i, i + CHUNK), { onConflict: 'user_id,id' });
          if (error) throw error;
        }
      }
      // Bajas: en orden inverso.
      for (const t of [...TABLES].reverse()) {
        const ids = diff[t].remove;
        for (let i = 0; i < ids.length; i += CHUNK) {
          const { error } = await client.from(t).delete().eq('user_id', userId).in('id', ids.slice(i, i + CHUNK));
          if (error) throw error;
        }
      }
    },
  };
}
