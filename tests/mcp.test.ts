import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { handle, tokenMatches } from '../api/mcp/[token]';
import { fromRows, toRows, type Diff, type Rows } from '../src/core/rows';
import type { State } from '../src/core/types';
import type { Backend } from '../src/data/backend';
import {
  AI_NOTE, addMovement, aiId, balances, deleteAiMovement, findOne, listAccountsAndCategories, searchMovements, todayIn, type Ctx,
} from '../src/server/finance';
import { createServer } from '../src/server/mcp';

const TODAY = '2026-12-14';

const seed = (): State => ({
  v: 2,
  acc: [
    { id: 'ef', name: 'Efectivo', color: '#000', init: 1000, on: true },
    { id: 'bb', name: 'BBVA', color: '#111', init: 5000, on: true },
    { id: 'tc', name: 'Tarjeta Oro', color: '#222', init: -2000, on: false },
    { id: 'tv', name: 'Tarjeta Vieja', color: '#333', init: 0, on: false, arch: true },
  ],
  cat: [
    { id: 'sup', name: 'Supermercado', kind: 'out' },
    { id: 'tra', name: 'Transporte', kind: 'out' },
    { id: 'gas', name: 'Gasolina', kind: 'out', parent: 'tra' },
    { id: 'com', name: 'Comida fuera', kind: 'out' },
    { id: 'caf', name: 'Café', kind: 'out', parent: 'com' },
    { id: 'reg', name: 'Regalos', kind: 'out' },
    { id: 'caf2', name: 'Café', kind: 'out', parent: 'reg' },
    { id: 'sue', name: 'Sueldo', kind: 'in' },
  ],
  mov: [
    { id: 'm1', type: 'out', amount: 300, date: '2026-12-02', acc: 'bb', to: '', desc: 'Walmart', cat: 'sup', rep: 'none', skip: [] },
    { id: 'm2', type: 'in', amount: 10000, date: '2026-12-15', acc: 'bb', to: '', desc: 'Quincena', cat: 'sue', rep: '2w', skip: [] },
    { id: 'm3', type: 'out', amount: 50, date: '2026-11-30', acc: 'ef', to: '', desc: 'Café', cat: 'caf', rep: 'none', skip: [] },
  ],
});

function memoryBackend(S: State) {
  let db: Rows = toRows(S);
  const b: Backend & { db: Rows } = {
    get db() { return db; },
    async pull() { return structuredClone(db); },
    async push(d: Diff) {
      for (const t of ['accounts', 'categories', 'movements'] as const) {
        const map = new Map<string, unknown>(db[t].map((r) => [r.id, r]));
        for (const r of d[t].upsert) map.set(r.id, r);
        for (const id of d[t].remove) map.delete(id);
        (db as unknown as Record<string, unknown[]>)[t] = [...map.values()];
      }
    },
  };
  return b;
}

let backend: ReturnType<typeof memoryBackend>;
let n = 0;
const ctx = (): Ctx => ({ backend, today: TODAY, newId: () => `ia-test-${String(++n).padStart(3, '0')}` });
const state = () => fromRows(backend.db);

beforeEach(() => {
  backend = memoryBackend(seed());
  n = 0;
});

describe('registrar movimiento', () => {
  it('registra un gasto con cuenta y categoría escritas a medias, y da el saldo nuevo', async () => {
    const out = await addMovement(ctx(), { tipo: 'gasto', monto: 500, cuenta: 'bbva', categoria: 'super', descripcion: 'Soriana' });
    const m = state().mov.find((x) => x.id === 'ia-test-001')!;
    expect(m).toMatchObject({ type: 'out', amount: 500, date: TODAY, acc: 'bb', cat: 'sup', desc: 'Soriana', note: AI_NOTE, rep: 'none' });
    expect(out).toContain('Registrado');
    expect(out).toContain('BBVA $4,200.00'); // 5000 - 300 - 500
  });

  it('entiende subcategorías y rutas, sin importar acentos', async () => {
    await addMovement(ctx(), { tipo: 'gasto', monto: 800, cuenta: 'Efectivo', categoria: 'gasolina' });
    await addMovement(ctx(), { tipo: 'gasto', monto: 60, cuenta: 'Efectivo', categoria: 'comida fuera › cafe' });
    const [a, b] = state().mov.filter((m) => m.id.startsWith('ia'));
    expect(a.cat).toBe('gas');
    expect(a.desc).toBe('Transporte › Gasolina');
    expect(b.cat).toBe('caf');
  });

  it('no adivina: categoría ambigua o inexistente devuelve opciones y no registra nada', async () => {
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 60, cuenta: 'Efectivo', categoria: 'café' })).rejects.toThrow(/varias categorías.*Comida fuera › Café.*Regalos › Café/);
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 60, cuenta: 'Efectivo', categoria: 'Mascotas' })).rejects.toThrow(/No existe la categoría.*Supermercado/);
    expect(state().mov).toHaveLength(3);
  });

  it('pide la cuenta si falta, es ambigua, no existe o está archivada', async () => {
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 1 })).rejects.toThrow(/Falta la cuenta.*Efectivo, BBVA, Tarjeta Oro/);
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 1, cuenta: 'e' })).rejects.toThrow(/varias cuentas: Efectivo, Tarjeta Oro/);
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 1, cuenta: 'Banorte' })).rejects.toThrow(/No existe la cuenta/);
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 1, cuenta: 'Tarjeta Vieja' })).rejects.toThrow(/No existe la cuenta/);
    expect(state().mov).toHaveLength(3);
  });

  it('registra transferencias (retiro de efectivo) y muestra ambos saldos', async () => {
    const out = await addMovement(ctx(), { tipo: 'transferencia', monto: 1000, cuenta: 'BBVA', cuenta_destino: 'efectivo', categoria: 'Supermercado' });
    const m = state().mov.find((x) => x.id.startsWith('ia'))!;
    expect(m).toMatchObject({ type: 'tr', acc: 'bb', to: 'ef', cat: '' });
    expect(out).toContain('BBVA $3,700.00; Efectivo $1,950.00');
    await expect(addMovement(ctx(), { tipo: 'transferencia', monto: 1, cuenta: 'BBVA' })).rejects.toThrow(/cuenta destino/);
    await expect(addMovement(ctx(), { tipo: 'transferencia', monto: 1, cuenta: 'BBVA', cuenta_destino: 'bbva' })).rejects.toThrow(/la misma/);
  });

  it('valida monto y fecha; fecha futura muestra saldo proyectado', async () => {
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 0, cuenta: 'BBVA' })).rejects.toThrow(/mayor que cero/);
    await expect(addMovement(ctx(), { tipo: 'gasto', monto: 1, cuenta: 'BBVA', fecha: '2026-02-30' })).rejects.toThrow(/Fecha no válida/);
    const out = await addMovement(ctx(), { tipo: 'gasto', monto: 99.999, cuenta: 'BBVA', fecha: '2026-12-20', por_confirmar: true });
    expect(state().mov.find((x) => x.id.startsWith('ia'))).toMatchObject({ amount: 100, prov: true, date: '2026-12-20' });
    expect(out).toContain('al 2026-12-20 (proyectado)');
    expect(out).toContain('BBVA $14,600.00'); // 5000 - 300 + 10000 (quincena del 15) - 100
  });

  it('sin categoría, usa la de movimientos anteriores con la misma descripción', async () => {
    await addMovement(ctx(), { tipo: 'gasto', monto: 420, cuenta: 'BBVA', descripcion: 'walmart' });
    await addMovement(ctx(), { tipo: 'gasto', monto: 30, cuenta: 'BBVA', descripcion: 'Tienda nueva' });
    const [a, b] = state().mov.filter((m) => m.id.startsWith('ia'));
    expect(a.cat).toBe('sup');
    expect(b.cat).toBe('');
  });

  it('evita duplicados por reintento, salvo que se confirme', async () => {
    const input = { tipo: 'gasto' as const, monto: 45, cuenta: 'Efectivo', descripcion: 'Café' };
    await addMovement(ctx(), input);
    await expect(addMovement(ctx(), input)).rejects.toThrow(/Ya existe uno igual/);
    await addMovement(ctx(), { ...input, aunque_se_repita: true });
    expect(state().mov.filter((m) => m.id.startsWith('ia'))).toHaveLength(2);
  });
});

describe('saldo fijo', () => {
  it('un gasto pasado registrado por IA recalcula el ajuste y guarda ambos cambios', async () => {
    const S = seed();
    S.mov.push({ id: 'aj', type: 'adj', amount: 0, date: '2026-12-10', acc: 'bb', to: '', desc: 'Ajuste', cat: '', rep: 'none', skip: [], bal: 4500 });
    backend = memoryBackend(S);
    expect(await balances(ctx())).toContain('BBVA: $4,500.00');
    const out = await addMovement(ctx(), { tipo: 'gasto', monto: 100, cuenta: 'BBVA', fecha: '2026-12-05', descripcion: 'olvidado' });
    expect(out).toContain('BBVA $4,500.00'); // hoy no cambia
    const aj = state().mov.find((m) => m.id === 'aj')!;
    expect(aj).toMatchObject({ amount: -100, bal: 4500 }); // 5000 - 300 - 100 = 4600 → 4500
    const pushes: number[] = [];
    const push = backend.push;
    backend.push = async (d) => { pushes.push(d.movements.upsert.length + d.movements.remove.length + d.accounts.upsert.length); return push(d); };
    await deleteAiMovement(ctx());
    expect(pushes).toEqual([2]); // el borrado y el ajuste recalculado, nada más
    expect(state().mov.find((m) => m.id === 'aj')!.amount).toBe(-200);
    expect(await searchMovements(ctx(), { tipo: 'ajuste' })).toContain('saldo fijado $4,500.00');
  });
});

describe('consultas', () => {
  it('saldos de hoy y proyectados; el neto excluye cuentas desmarcadas y archivadas', async () => {
    const hoy = await balances(ctx());
    expect(hoy).toContain('BBVA: $4,700.00');
    expect(hoy).toContain('Tarjeta Oro: -$2,000.00 (no suma al neto)');
    expect(hoy).not.toContain('Vieja');
    expect(hoy).toContain('Saldo neto: $5,650.00');
    expect(await balances(ctx(), '2026-12-31')).toContain('BBVA: $24,700.00'); // quincenas 15 y 29
  });

  it('busca en el mes actual por omisión, expande recurrentes y suma totales', async () => {
    const out = await searchMovements(ctx(), {});
    expect(out.split('\n')[0]).toBe('3 movimiento(s) del 2026-12-01 al 2026-12-31. Ingresos $20,000.00, gastos $300.00 (sin contar transferencias ni ajustes).');
    expect(out.split('\n')[1]).toContain('2026-12-29 · Ingreso $10,000.00 · Quincena · BBVA · Sueldo');
  });

  it('filtra por categoría (con subcategorías), texto, cuenta y tipo; respeta el límite', async () => {
    const comida = await searchMovements(ctx(), { desde: '2026-11-01', categoria: 'Comida fuera' });
    expect(comida).toMatch(/^1 movimiento\(s\).*gastos \$50\.00/);
    expect(await searchMovements(ctx(), { desde: '2026-11-01', texto: 'walmart' })).toMatch(/^1 movimiento/);
    expect(await searchMovements(ctx(), { cuenta: 'efectivo' })).toMatch(/^0 movimiento/);
    expect(await searchMovements(ctx(), { tipo: 'ingreso', limite: 1 })).toContain('… y 1 más');
  });

  it('lista cuentas activas y categorías agrupadas', async () => {
    const out = await listAccountsAndCategories(ctx());
    expect(out).toContain('Hoy: 2026-12-14');
    expect(out).toContain('Cuentas: Efectivo, BBVA, Tarjeta Oro (no suma al neto)');
    expect(out).toContain('Transporte (Gasolina)');
    expect(out).toContain('Categorías de ingreso: Sueldo');
  });
});

describe('borrar', () => {
  it('borra el último registrado por IA, o uno por id, y nunca los de la app', async () => {
    await addMovement(ctx(), { tipo: 'gasto', monto: 10, cuenta: 'Efectivo', descripcion: 'uno' });
    await addMovement(ctx(), { tipo: 'gasto', monto: 20, cuenta: 'Efectivo', descripcion: 'dos' });
    expect(await deleteAiMovement(ctx())).toContain('dos');
    await expect(deleteAiMovement(ctx(), 'm1')).rejects.toThrow(/no lo registró la IA/);
    expect(await deleteAiMovement(ctx(), 'ia-test-001')).toContain('uno');
    await expect(deleteAiMovement(ctx())).rejects.toThrow(/No hay movimientos registrados por IA/);
    expect(state().mov.map((m) => m.id).sort()).toEqual(['m1', 'm2', 'm3']);
  });
});

describe('utilidades', () => {
  it('los ids de IA crecen con el tiempo', async () => {
    const a = aiId();
    await new Promise((r) => setTimeout(r, 5));
    expect(aiId() > a).toBe(true);
    expect(a).toMatch(/^ia[0-9a-z]{13}$/);
  });

  it('fecha de hoy según la zona horaria', () => {
    const now = new Date('2026-12-15T03:00:00Z'); // 14 dic, 21:00 en Ciudad de México
    expect(todayIn('America/Mexico_City', now)).toBe('2026-12-14');
    expect(todayIn('UTC', now)).toBe('2026-12-15');
  });

  it('búsqueda tolerante', () => {
    const names = ['BBVA', 'Banorte', 'Efectivo'];
    expect(findOne(names, (x) => [x], 'EFECTIVO').hit).toBe('Efectivo');
    expect(findOne(names, (x) => [x], 'b').options).toEqual(['BBVA', 'Banorte']);
    expect(findOne(names, (x) => [x], '').options).toEqual([]);
  });

  it('token: exige longitud mínima y coincidencia exacta', () => {
    const t = 'x'.repeat(40);
    expect(tokenMatches(t, t)).toBe(true);
    expect(tokenMatches(t + 'y', t)).toBe(false);
    expect(tokenMatches('', '')).toBe(false);
    expect(tokenMatches('corto', 'corto')).toBe(false);
  });
});

describe('protocolo MCP', () => {
  async function rpc(method: string, params: unknown = {}) {
    const server = createServer(async () => ctx());
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    const res = await transport.handleRequest(
      new Request('http://localhost/api/mcp/x', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
    );
    expect(res.status).toBe(200);
    return (await res.json()) as { result: any; error?: unknown };
  }

  it('se inicializa y anuncia las cinco acciones', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
    expect(init.result.serverInfo.name).toBe('finanzas');
    expect(init.result.instructions).toContain('registrar_movimiento');
    const { result } = await rpc('tools/list');
    expect(result.tools.map((t: { name: string }) => t.name)).toEqual([
      'ver_cuentas_y_categorias', 'registrar_movimiento', 'consultar_saldos', 'buscar_movimientos', 'borrar_movimiento_ia',
    ]);
  });

  it('registra un gasto de punta a punta y reporta errores como texto', async () => {
    const ok = await rpc('tools/call', { name: 'registrar_movimiento', arguments: { tipo: 'gasto', monto: 500, cuenta: 'BBVA', categoria: 'Supermercado' } });
    expect(ok.result.isError).toBeFalsy();
    expect(ok.result.content[0].text).toContain('Gasto $500.00');
    expect(state().mov).toHaveLength(4);

    const bad = await rpc('tools/call', { name: 'registrar_movimiento', arguments: { tipo: 'gasto', monto: 5, cuenta: 'Nadie' } });
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toContain('No existe la cuenta');
  });

  it('un error del servidor llega como texto de diagnóstico', async () => {
    backend.pull = async () => { throw { message: 'permission denied for table movements', code: '42501' }; };
    const r = await rpc('tools/call', { name: 'consultar_saldos', arguments: {} });
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toBe('Error del servidor: permission denied for table movements');
  });
});


describe('función de Vercel', () => {
  const T = 'k'.repeat(40);
  const req = (url: string, method: string, body?: unknown) =>
    new Request(url, {
      method,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: body ? JSON.stringify(body) : undefined,
    });

  it('token incorrecto: 404; GET con token: 405 inmediato; POST: responde MCP', async () => {
    process.env.MCP_TOKEN = T;
    expect((await handle(req('https://x.app/api/mcp/otro', 'POST', {}))).status).toBe(404);
    const get = await handle(req(`https://x.app/api/mcp/${T}`, 'GET'));
    expect(get.status).toBe(405);
    expect(await get.text()).toContain('Conector de Finanzas activo');
    const list = await handle(req(`https://x.app/api/mcp/[token]?token=${T}`, 'POST', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }));
    expect(list.status).toBe(200);
    expect((await list.json()).result.tools).toHaveLength(5);
    delete process.env.MCP_TOKEN;
  });
});
