-- Esquema de Finanzas para Supabase (PostgreSQL).
--
-- Cada fila pertenece a un usuario (user_id) y las reglas RLS de abajo hacen
-- que cada quien solo pueda leer y modificar sus propias filas. La clave
-- publicable que usa la app en el navegador no puede saltarse estas reglas.
--
-- Cómo aplicarlo: Supabase → SQL Editor → pegar este archivo → Run.

create table if not exists public.accounts (
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id           text not null,
  name         text not null,
  color        text not null default '#039be5',
  init_balance numeric(14, 2) not null default 0,
  visible      boolean not null default true,
  archived     boolean not null default false,
  position     integer not null default 0,
  updated_at   timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.categories (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null,
  name       text not null,
  kind       text not null check (kind in ('in', 'out')),
  parent     text,
  position   integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.movements (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id         text not null,
  type       text not null check (type in ('in', 'out', 'tr', 'adj')),
  -- Positivo, salvo en ajustes ('adj'), donde el signo indica si suma o resta.
  amount     numeric(14, 2) not null,
  -- En series recurrentes, la fecha de la primera ocurrencia.
  date       date not null,
  acc        text not null,
  to_acc     text,
  descr      text not null default '',
  cat        text,
  rep        text not null default 'none' check (rep in ('none', 'w', '2w', 'm')),
  -- Ocurrencias omitidas de una serie (YYYY-MM-DD).
  skip       text[] not null default '{}',
  prov       boolean not null default false,
  note       text,
  ext        text,
  series     text,
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check (type <> 'tr' or to_acc is not null),
  check (type = 'adj' or amount > 0)
);

create index if not exists movements_user_date on public.movements (user_id, date);

-- updated_at se actualiza solo en cada cambio.
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['accounts', 'categories', 'movements'] loop
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- Seguridad: cada usuario solo ve y modifica sus filas.
alter table public.accounts   enable row level security;
alter table public.categories enable row level security;
alter table public.movements  enable row level security;

do $$
declare t text;
begin
  foreach t in array array['accounts', 'categories', 'movements'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format(
      'create policy "own rows" on public.%I for all to authenticated
         using (user_id = (select auth.uid()))
         with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Permisos de la API para usuarios con sesión (las reglas de arriba siguen aplicando).
grant select, insert, update, delete on public.accounts, public.categories, public.movements to authenticated;
