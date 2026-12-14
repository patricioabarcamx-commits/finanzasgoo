import { describe, expect, it } from 'vitest';
import { applyImport, buildImport, exportCSV, parseAmount, parseBackup, parseCSV, parseDate, type ImportResult } from '../src/core/csv';
import { balancesAt } from '../src/core/ledger';
import { emptyState } from '../src/core/types';

const SAMPLE = `﻿id,fecha,importe_MXN,concepto,categoria,tipo,cuenta,contracuenta,estado,nota,referencia
MW-1,2024-04-08,-20.00,Tortillas,Alimentos ► Alimentos casa,gasto,Efectivo,,prioritario,,
MW-2,2024-04-08,-509.00,Libro,Personal ► Compras personales ► Hobbies,gasto,Efectivo,,prioritario,,
MW-3,2024-04-11,2500.00,Sueldo,Ingresos ► Sueldo,ingreso,Efectivo,,prioritario,,
MW-4,2024-04-12,-1087.00,Pago tarjeta,,transferencia interna,Efectivo,Tarjeta,prioritario,,
MW-5,2024-04-12,1087.00,Pago tarjeta,,transferencia interna,Tarjeta,Efectivo,prioritario,,
MW-6,2024-04-13,400.00,Del ahorro,,transferencia interna,Efectivo,Ahorro,prioritario,,
MW-7,2024-04-14,-15.50,Ajuste,,ajuste de saldo,Efectivo,,prioritario,,
MW-8,2024-04-15,0,Vacío,,ajuste de saldo,Efectivo,,prioritario,,
H-1,2025-03-01,-21.00,Cocacola,Personal ► Hormiga,gasto,,,complemento provisional,"Pendiente, confirmar","Tabla.md fila 7, día 53, EFECTIVO"
H-2,2025-03-02,-50,Préstamo,,deuda / prestamo,Efectivo,,prioritario,,`;

const parsed = () => buildImport(parseCSV(SAMPLE)) as ImportResult;

describe('lectura de CSV', () => {
  it('maneja comillas, comas internas y punto y coma', () => {
    expect(parseCSV('a,b\n"x, y","di ""hola"""\n')).toEqual([['a', 'b'], ['x, y', 'di "hola"']]);
    expect(parseCSV('a;b\r\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('fechas y montos en formatos comunes', () => {
    expect(parseDate('2024-4-8')).toBe('2024-04-08');
    expect(parseDate('08/04/2024')).toBe('2024-04-08');
    expect(parseAmount('$1,234.50')).toBe(1234.5);
    expect(parseAmount('(15.00)')).toBe(-15);
    expect(parseAmount('12,5')).toBe(12.5);
  });

  it('pide columnas de fecha e importe', () => {
    expect(buildImport(parseCSV('a,b\n1,2'))).toHaveProperty('error');
  });
});

describe('importación del historial', () => {
  it('une las transferencias registradas desde ambas cuentas', () => {
    const r = parsed();
    const tr = r.items.filter((i) => i.type === 'tr');
    expect(r.mergedTransfers).toBe(1);
    expect(tr.map((t) => [t.accName, t.toName, t.amount])).toEqual([
      ['Efectivo', 'Tarjeta', 1087],
      ['Ahorro', 'Efectivo', 400],
    ]);
  });

  it('clasifica tipos, categorías de varios niveles y provisionales', () => {
    const r = parsed();
    expect(r.skipped).toBe(1);
    const by = Object.fromEntries(r.items.map((i) => [i.ext, i]));
    expect(by['MW-2'].path).toEqual(['Personal', 'Compras personales', 'Hobbies']);
    expect(by['MW-3'].type).toBe('in');
    expect(by['MW-7']).toMatchObject({ type: 'adj', amount: -15.5 });
    expect(by['H-1']).toMatchObject({ accName: 'Efectivo', prov: true, note: 'Pendiente, confirmar' });
    expect(by['H-2']).toMatchObject({ type: 'out', path: ['Deuda / prestamo'] });
  });

  it('crea cuentas y subcategorías, y no duplica al importar de nuevo', () => {
    const r = parsed();
    const { state, added } = applyImport(emptyState(), r.items, 'replace');
    expect(added).toBe(8);
    expect(state.acc.map((a) => a.name)).toEqual(['Efectivo', 'Tarjeta', 'Ahorro']);
    const sub = state.cat.find((c) => c.name === 'Compras personales › Hobbies')!;
    expect(state.cat.find((c) => c.id === sub.parent)!.name).toBe('Personal');
    const again = applyImport(state, r.items, 'add');
    expect(again.added).toBe(0);
  });

  it('los saldos coinciden con la suma del archivo', () => {
    const { state } = applyImport(emptyState(), parsed().items, 'replace');
    const b = balancesAt(state, '2026-12-31');
    const id = (n: string) => state.acc.find((a) => a.name === n)!.id;
    // −20 −509 +2500 −1087 +400 −15.50 −21 −50
    expect(b[id('Efectivo')]).toBe(1197.5);
    expect(b[id('Tarjeta')]).toBe(1087);
    expect(b[id('Ahorro')]).toBe(-400);
  });
});

describe('exportación', () => {
  it('se puede volver a importar con el mismo resultado', () => {
    const { state } = applyImport(emptyState(), parsed().items, 'replace');
    const rows = state.mov.map((m) => ({ m, d: m.date }));
    const csv = exportCSV(state, rows);
    const back = applyImport(emptyState(), (buildImport(parseCSV(csv)) as ImportResult).items, 'replace').state;
    const sum = (s: typeof state) => Object.values(balancesAt(s, '2026-12-31')).sort();
    expect(sum(back)).toEqual(sum(state));
    expect(back.mov.length).toBe(state.mov.length);
  });

  it('acepta el respaldo JSON del prototipo', () => {
    const proto = { v: 2, acc: [{ id: 'a', name: 'X', color: '#000', init: '10', on: true }], cat: [], mov: [{ id: 'm', type: 'out', amount: 5, date: '2026-01-01', acc: 'a', desc: 'y', rep: 'none' }] };
    const S = parseBackup(JSON.stringify(proto))!;
    expect(S.acc[0].init).toBe(10);
    expect(S.mov[0]).toMatchObject({ skip: [], cat: '', to: '' });
    expect(parseBackup('{"x":1}')).toBeNull();
  });
});
