-- Ajustes como saldo fijo: el ajuste guarda el saldo real de la cuenta al
-- cierre de su fecha; la app recalcula su monto cuando cambian movimientos
-- anteriores.
alter table public.movements add column if not exists bal numeric(14, 2);
