# Finanzas

Calendario financiero personal: los ingresos, egresos y transferencias aparecen
como eventos en un calendario mensual, se mueven arrastrándolos, y al elegir un
día se ve el saldo proyectado de cada cuenta. Funciona en computadora y teléfono
(se instala como app desde el navegador) y guarda los datos en Supabase.

## Qué incluye

- Calendario mensual con movimientos como eventos; arrastrar para cambiarlos de
  día (en teléfono: mantener presionado y arrastrar).
- Saldo proyectado al cierre de cada día, por cuenta y total.
- Varias cuentas, transferencias entre cuentas, ajustes de saldo y cuentas archivadas.
- Movimientos que se repiten (semanal, quincenal, mensual), con cambios a una
  sola fecha o a toda la serie.
- Vista de movimientos con categorías y subcategorías, filtros y rango de fechas.
- Importar CSV (incluido el historial de MoneyWiz) o un respaldo JSON; exportar a CSV o JSON.
- Sincronización con la nube y funcionamiento sin conexión: los cambios se
  guardan en el dispositivo y se suben al reconectar.

## Cómo está hecho

| Carpeta | Qué hay |
|---|---|
| `src/core/` | Lógica sin interfaz: fechas, series recurrentes, saldos, CSV, conversión a filas. Con pruebas en `tests/`. |
| `src/data/` | `store.ts` guarda en el dispositivo y sincroniza solo lo que cambió; `supabase.ts` habla con la base de datos. |
| `src/ui/app.js` | La interfaz (calendario, vista de movimientos, diálogos). |
| `src/main.ts` | Arranque e inicio de sesión. |
| `supabase/migrations/` | Tablas y reglas de seguridad (RLS) de la base de datos. |

Vite + TypeScript, `@supabase/supabase-js` y `vite-plugin-pwa`.

## Puesta en marcha

### 1. Supabase (base de datos e inicio de sesión)

1. Crea un proyecto en [supabase.com](https://supabase.com) (plan gratuito).
2. En **SQL Editor**, pega el contenido de `supabase/migrations/0001_init.sql` y presiona **Run**.
3. Con el botón **Connect** del panel (o en **Project Settings → API Keys**) copia la
   **Project URL** y la **publishable key** (en proyectos antiguos, la *anon key*). Nunca uses la *secret* / *service_role* key en la app.
4. En **Authentication → URL Configuration**, pon como *Site URL* la dirección
   donde publiques la app (por ejemplo `https://finanzas.vercel.app`).
5. Después de crear tu propia cuenta en la app, conviene desactivar los registros
   nuevos en **Authentication → Sign In / Providers → Allow new users to sign up**.

### 2. Publicar (Vercel)

1. En [vercel.com](https://vercel.com) entra con tu GitHub e importa este repositorio.
2. Vercel detecta Vite. En **Environment Variables** agrega
   `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con los valores del paso 1.3.
3. **Deploy**. Cada cambio que llegue a `main` se publica solo.

### 3. Traer tus datos

Entra a la app, crea tu cuenta y usa **Importar mis datos** con el respaldo
`.json` del prototipo o tu CSV.

## Desarrollo

```bash
npm install
cp .env.example .env.local   # opcional: sin estas variables la app funciona en modo local
npm run dev                  # http://localhost:5173
npm test                     # pruebas
npm run build                # verificación de tipos y compilación a dist/
```

Sin variables de Supabase la app corre en **modo local**: todo se guarda solo en el navegador.

## Seguridad

- Cada fila de la base de datos lleva el `user_id` de su dueño y las reglas RLS
  impiden leer o modificar filas de otro usuario, aunque se use la clave publicable.
- Las claves van en variables de entorno (`.env.local`, Vercel), nunca en el repositorio.
