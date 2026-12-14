// Conector de IA (MCP) para Claude y ChatGPT.
//
// Dirección: https://<tu-app>.vercel.app/api/mcp/<MCP_TOKEN>
// La dirección completa funciona como contraseña: quien la tenga puede leer y
// registrar movimientos. No la compartas.
//
// Variables de entorno (solo en Vercel, nunca en el código):
//   VITE_SUPABASE_URL     la misma que usa la app
//   SUPABASE_SECRET_KEY   llave secreta de Supabase (sb_secret_...)
//   MCP_TOKEN             texto aleatorio largo (mínimo 32 caracteres)
//   OWNER_EMAIL           correo con el que entras a la app
//   APP_TZ                opcional, zona horaria (por omisión America/Mexico_City)

import { createHash, timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { supabaseBackend } from '../../src/data/backend.js';
import { todayIn, type Ctx } from '../../src/server/finance.js';
import { createServer } from '../../src/server/mcp.js';

const env = (k: string): string => (process.env[k] ?? '').trim();
const MIN_TOKEN = 32;

const digest = (s: string) => createHash('sha256').update(s).digest();

/** Compara el token sin revelar por el tiempo de respuesta cuánto coincide. */
export function tokenMatches(given: string, expected: string): boolean {
  if (expected.length < MIN_TOKEN) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

let client: SupabaseClient | null = null;
let ownerId: string | null = null;

async function getCtx(): Promise<Ctx> {
  const url = env('SUPABASE_URL') || env('VITE_SUPABASE_URL');
  const secret = env('SUPABASE_SECRET_KEY');
  const email = env('OWNER_EMAIL').toLowerCase();
  const missing = [!url && 'VITE_SUPABASE_URL', !secret && 'SUPABASE_SECRET_KEY', !email && 'OWNER_EMAIL'].filter(Boolean);
  if (missing.length) throw new Error(`Faltan variables en Vercel: ${missing.join(', ')}. Agrégalas y vuelve a publicar.`);
  if (!/^https:\/\/[^/]+\.supabase\.co\/?$/.test(url)) throw new Error('VITE_SUPABASE_URL no parece una dirección de Supabase (https://xxxx.supabase.co).');
  if (secret.startsWith('sb_publishable_')) throw new Error('SUPABASE_SECRET_KEY tiene la llave pública (sb_publishable_); debe ser la secreta (sb_secret_).');
  client ??= createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  if (!ownerId) {
    for (let page = 1; !ownerId; page++) {
      const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) {
        client = null;
        throw new Error(`Supabase rechazó la llave SUPABASE_SECRET_KEY (${error.message}). Revisa que sea la secret key completa del mismo proyecto.`);
      }
      ownerId = data.users.find((u) => u.email?.toLowerCase() === email)?.id ?? null;
      if (data.users.length < 1000) break;
    }
    if (!ownerId) throw new Error(`OWNER_EMAIL (${email}) no corresponde a ningún usuario de Supabase. Usa el correo con el que entras a la app.`);
  }
  return { backend: supabaseBackend(client, ownerId), today: todayIn(env('APP_TZ') || 'America/Mexico_City') };
}

export async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // Vercel puede entregar el token como ?token=... (ruta dinámica) o en la ruta.
  const token = url.searchParams.get('token') ?? decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
  if (!tokenMatches(token, env('MCP_TOKEN'))) return new Response('Not found', { status: 404 });

  // Sin sesiones no hay canal de avisos abierto: GET y DELETE se rechazan de
  // inmediato (si no, la petición quedaría esperando hasta agotar el tiempo).
  if (request.method !== 'POST') {
    return Response.json(
      { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. Conector de Finanzas activo: usa POST.' }, id: null },
      { status: 405, headers: { allow: 'POST' } },
    );
  }

  const server = createServer(getCtx);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
