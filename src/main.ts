import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { emptyState } from './core/types';
import { Store, type SyncStatus } from './data/store';
import { supabase, supabaseBackend } from './data/supabase';
import { startApp } from './ui/app.js';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;

registerSW({ immediate: true });

const STATUS: Record<SyncStatus, [string, string]> = {
  local: ['Sin nube: configura Supabase para sincronizar.', 'warn'],
  saving: ['Guardando…', ''],
  saved: ['Guardado en la nube', 'ok'],
  offline: ['Sin conexión: guardado en este dispositivo; se subirá al reconectar.', 'warn'],
};
const showStatus = (s: SyncStatus) => {
  const el = $('#sync');
  el.textContent = STATUS[s][0];
  el.className = 'lbl ' + STATUS[s][1];
};

let started = false;

async function openApp(user: { id: string; email?: string } | null) {
  if (started) return;
  started = true;
  $('#auth').hidden = true;
  $('#boot').hidden = false;
  const store = new Store(
    user ? user.id : 'local',
    user && supabase ? supabaseBackend(supabase, user.id) : null,
    showStatus,
  );
  const state = (await store.start()) ?? emptyState();
  $('#boot').hidden = true;
  $('#shell').hidden = false;
  startApp({
    state,
    store,
    cloud: !!user,
    email: user?.email ?? '',
    onSignOut: async () => {
      if (store.hasPending() && !confirmLeave()) return;
      await supabase?.auth.signOut();
      location.reload();
    },
  });
}

// window.confirm puede estar bloqueado; si lo está, se permite salir.
function confirmLeave(): boolean {
  try {
    return window.confirm('Hay cambios que aún no se suben a la nube. ¿Cerrar sesión de todos modos?');
  } catch {
    return true;
  }
}

// ---------- Inicio de sesión
type AuthMode = 'signin' | 'signup' | 'forgot' | 'reset';
let authMode: AuthMode = 'signin';

function setAuthMode(m: AuthMode) {
  authMode = m;
  const t: Record<AuthMode, [string, string]> = {
    signin: ['Entrar a Finanzas', 'Entrar'],
    signup: ['Crear tu cuenta', 'Crear cuenta'],
    forgot: ['Recuperar contraseña', 'Enviar enlace'],
    reset: ['Nueva contraseña', 'Guardar contraseña'],
  };
  $('#authT').textContent = t[m][0];
  $('#authGo').textContent = t[m][1];
  $('#authEW').hidden = m === 'reset';
  ($('#authE') as HTMLInputElement).required = m !== 'reset';
  const p = $<HTMLInputElement>('#authP');
  p.closest('label')!.hidden = m === 'forgot';
  p.required = m !== 'forgot';
  p.autocomplete = m === 'signin' ? 'current-password' : 'new-password';
  $('#authMode').textContent = m === 'signin' ? '¿No tienes cuenta? Crea una' : 'Ya tengo cuenta: entrar';
  $('#authForgot').hidden = m !== 'signin';
  $('#authErr').textContent = '';
  $('#authMsg').textContent = '';
}

const ERRORS: [RegExp, string][] = [
  [/invalid login credentials/i, 'Correo o contraseña incorrectos.'],
  [/email not confirmed/i, 'Confirma tu correo con el enlace que te enviamos y vuelve a entrar.'],
  [/already registered/i, 'Ese correo ya tiene cuenta: entra con tu contraseña.'],
  [/signups not allowed|signup.*disabled/i, 'El registro de cuentas nuevas está desactivado.'],
  [/password should be at least/i, 'La contraseña debe tener al menos 8 caracteres.'],
  [/rate limit/i, 'Demasiados intentos. Espera unos minutos.'],
];
const friendly = (msg: string) => ERRORS.find(([r]) => r.test(msg))?.[1] ?? msg;

function showAuth() {
  $('#boot').hidden = true;
  $('#auth').hidden = false;
  $('#authE').focus();
}

$('#authMode').onclick = () => setAuthMode(authMode === 'signin' ? 'signup' : 'signin');
$('#authForgot').onclick = () => setAuthMode('forgot');
$('#authF').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!supabase) return;
  const email = $<HTMLInputElement>('#authE').value.trim();
  const password = $<HTMLInputElement>('#authP').value;
  const go = $<HTMLButtonElement>('#authGo');
  go.disabled = true;
  $('#authErr').textContent = '';
  try {
    if (authMode === 'signin') {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
    } else if (authMode === 'signup') {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } });
      if (error) throw error;
      if (!data.session) {
        setAuthMode('signin');
        $('#authMsg').textContent = 'Te enviamos un correo para confirmar tu cuenta. Ábrelo y después entra aquí.';
      }
    } else if (authMode === 'forgot') {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
      if (error) throw error;
      $('#authMsg').textContent = 'Si el correo tiene cuenta, te llegará un enlace para cambiar la contraseña.';
    } else {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      const { data } = await supabase.auth.getSession();
      if (data.session) openApp(data.session.user);
    }
  } catch (err) {
    $('#authErr').textContent = friendly((err as Error).message || String(err));
  } finally {
    go.disabled = false;
  }
});

async function boot() {
  if (!supabase) return openApp(null);
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') {
      setAuthMode('reset');
      showAuth();
    } else if (event === 'SIGNED_IN' && session && authMode !== 'reset') {
      // Fuera del callback: supabase-js recomienda no esperar otras llamadas aquí.
      setTimeout(() => openApp(session.user), 0);
    } else if (event === 'SIGNED_OUT' && started) {
      location.reload();
    }
  });
  const { data } = await supabase.auth.getSession();
  if (data.session && !location.hash.includes('type=recovery')) openApp(data.session.user);
  else if (!started) showAuth();
}

setAuthMode('signin');
boot();
