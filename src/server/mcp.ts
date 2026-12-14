// Servidor MCP: describe las acciones para Claude y ChatGPT y las conecta con
// finance.ts. Se crea uno nuevo en cada petición (sin sesiones), que es lo que
// mejor encaja con las funciones de Vercel.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  UserError, addMovement, balances, deleteAiMovement, listAccountsAndCategories, searchMovements, type Ctx,
} from './finance.js';

const INSTRUCTIONS = `Finanzas personales del usuario (pesos mexicanos, MXN).
- Para registrar un gasto, ingreso o transferencia usa registrar_movimiento. Si no sabes los nombres de las cuentas o categorías, llama antes a ver_cuentas_y_categorias (una vez por conversación basta).
- Si el usuario no dice de qué cuenta salió el dinero y hay varias, pregúntale; no la adivines.
- La fecha por omisión es hoy. Responde al usuario en una línea confirmando lo registrado.`;

type Result = { content: { type: 'text'; text: string }[]; isError?: boolean };

/** Convierte errores en texto para la IA; los inesperados no muestran detalles internos. */
async function run(fn: () => Promise<string>): Promise<Result> {
  try {
    return { content: [{ type: 'text', text: await fn() }] };
  } catch (e) {
    let text: string;
    if (e instanceof UserError) text = e.message;
    else {
      console.error(e);
      // Solo el dueño (con el token) ve esto; ayuda a diagnosticar la configuración.
      const msg = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);
      text = `Error del servidor: ${msg.slice(0, 300)}`;
    }
    return { content: [{ type: 'text', text }], isError: true };
  }
}

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

export function createServer(ctx: () => Promise<Ctx>): McpServer {
  const server = new McpServer({ name: 'finanzas', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'ver_cuentas_y_categorias',
    {
      title: 'Ver cuentas y categorías',
      description: 'Nombres de las cuentas activas y de las categorías (con subcategorías), y la fecha de hoy.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => listAccountsAndCategories(await ctx())),
  );

  server.registerTool(
    'registrar_movimiento',
    {
      title: 'Registrar movimiento',
      description:
        'Registra un gasto, ingreso o transferencia entre cuentas (p. ej. retiro de efectivo: transferencia del banco a Efectivo). ' +
        'Usa los nombres de cuenta y categoría del usuario; si no coinciden, la respuesta trae las opciones válidas.',
      inputSchema: {
        tipo: z.enum(['gasto', 'ingreso', 'transferencia']),
        monto: z.number().positive().describe('Cantidad en pesos, positiva.'),
        descripcion: z.string().max(200).optional().describe('Concepto breve, p. ej. "Walmart".'),
        cuenta: z.string().optional().describe('Cuenta de la que sale (gasto/transferencia) o a la que entra (ingreso).'),
        cuenta_destino: z.string().optional().describe('Solo transferencias: cuenta a la que llega el dinero.'),
        categoria: z.string().optional().describe('Categoría o subcategoría, p. ej. "Supermercado" o "Transporte › Gasolina". Si se omite, se usa la de movimientos anteriores con la misma descripción. No aplica a transferencias.'),
        fecha: fecha.describe('AAAA-MM-DD. Por omisión, hoy.'),
        por_confirmar: z.boolean().optional().describe('true si aún no se sabe si se realizará (pago programado).'),
        aunque_se_repita: z.boolean().optional().describe('true solo si el usuario confirmó que es distinto de uno igual ya registrado.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (args) => run(async () => addMovement(await ctx(), args)),
  );

  server.registerTool(
    'consultar_saldos',
    {
      title: 'Consultar saldos',
      description: 'Saldo de cada cuenta y saldo neto al cierre de un día. En fechas futuras incluye los movimientos programados (proyección).',
      inputSchema: { fecha: fecha.describe('AAAA-MM-DD. Por omisión, hoy.') },
      annotations: { readOnlyHint: true },
    },
    async ({ fecha }) => run(async () => balances(await ctx(), fecha)),
  );

  server.registerTool(
    'buscar_movimientos',
    {
      title: 'Buscar movimientos',
      description:
        'Lista movimientos de un periodo (por omisión, el mes actual) con totales de ingresos y gastos. ' +
        'Filtra por texto, categoría (incluye sus subcategorías), cuenta o tipo. Más recientes primero.',
      inputSchema: {
        desde: fecha.describe('AAAA-MM-DD. Por omisión, el día 1 del mes actual.'),
        hasta: fecha.describe('AAAA-MM-DD. Por omisión, el último día del mes actual.'),
        texto: z.string().optional().describe('Busca en descripción, nota y categoría.'),
        categoria: z.string().optional(),
        cuenta: z.string().optional(),
        tipo: z.enum(['gasto', 'ingreso', 'transferencia', 'ajuste']).optional(),
        limite: z.number().int().min(1).max(200).optional().describe('Máximo de movimientos a listar (25 por omisión). Los totales cuentan todos.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => run(async () => searchMovements(await ctx(), args)),
  );

  server.registerTool(
    'borrar_movimiento_ia',
    {
      title: 'Borrar movimiento registrado por IA',
      description:
        'Borra un movimiento que registró la IA: el indicado por id o, sin id, el más reciente. ' +
        'Úsalo solo si el usuario pide deshacer o corregir. No puede borrar movimientos capturados en la app.',
      inputSchema: { id: z.string().optional().describe('Id que empieza con "ia" (aparece en las respuestas como "IA id=...").') },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ id }) => run(async () => deleteAiMovement(await ctx(), id)),
  );

  return server;
}
