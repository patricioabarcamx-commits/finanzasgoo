-- Permiso para el conector de IA (api/mcp), que usa la llave secreta
-- (rol service_role). Ese rol no pasa por RLS, por eso el conector filtra
-- siempre por el usuario dueño (OWNER_EMAIL).
grant select, insert, update, delete on public.accounts, public.categories, public.movements to service_role;
