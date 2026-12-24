import { Aperture, Camera, HardHat, Image, LogOut, MapPin, RefreshCw, RotateCcw, ShieldCheck, Upload, UserRound, X, createIcons } from 'lucide';

const icons = { Aperture, Camera, HardHat, Image, LogOut, MapPin, RefreshCw, RotateCcw, ShieldCheck, Upload, UserRound, X };
const currency = new Intl.DateTimeFormat('en-PK', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Karachi',
});

export const state = { config: null, actor: null, view: 'map' };
let authClient;
let session;
let toastTimer;
let cleanup;
const boundDialogs = new WeakSet();

export const get = selector => document.querySelector(selector);
export const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
export const drawIcons = () => createIcons({ icons });
export const escape = value => String(value ?? '').replace(/[&<>"']/g, char => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));
export const label = value => value ? value.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase()) : 'Unknown';
export const date = value => value ? `${currency.format(new Date(value))} PKT` : 'No qualifying evidence';
export const relative = value => {
  if (!value) return 'No qualifying evidence';
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(value)) / 60_000));
  if (!minutes) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
};
export const road = item => item.road_name || 'Unnamed road';
export const community = item => {
  const count = item.community_confirmation.independent_report_count;
  const term = count > 1 ? 'Community-confirmed' : 'Unverified';
  return `${term} · ${count} ${count === 1 ? 'report' : 'reports'}`;
};
export const badge = status => `<span class="badge" data-status="${escape(status)}">${escape(label(status))}</span>`;
export const shortId = id => id.slice(-8).toUpperCase();

async function token() {
  if (state.config?.demo) return session;
  if (!authClient) return null;
  const { data, error } = await authClient.auth.getSession();
  if (error) throw error;
  return data.session?.access_token;
}

export async function api(path, { method = 'GET', body, progress, signal } = {}) {
  const bearer = await token();
  const headers = new Headers(bearer ? { Authorization: `Bearer ${bearer}` } : {});
  if (body && !(body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(body);
  }
  if (progress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const cancel = () => xhr.abort();
      xhr.open(method, path);
      headers.forEach((value, key) => xhr.setRequestHeader(key, value));
      xhr.upload.addEventListener('progress', event => { if (event.lengthComputable) progress(event.loaded / event.total); });
      xhr.addEventListener('load', () => {
        let result;
        try { result = JSON.parse(xhr.responseText); } catch { /* use the general upload error */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(result);
        else reject(new Error(result?.detail || 'Upload failed. Try again.'));
      });
      xhr.addEventListener('error', () => reject(new Error('Connection interrupted. Your photo is ready to retry.')));
      xhr.upload.addEventListener('load', () => progress(1));
      xhr.addEventListener('abort', () => reject(new DOMException('Upload stopped.', 'AbortError')));
      xhr.addEventListener('loadend', () => signal?.removeEventListener('abort', cancel));
      if (signal?.aborted) return reject(new DOMException('Upload stopped.', 'AbortError'));
      signal?.addEventListener('abort', cancel, { once: true });
      xhr.send(body);
    });
  }
  const response = await fetch(path, { method, headers, body, signal });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.detail || `Request failed (${response.status}).`);
  }
  return response.status === 204 ? null : response.json();
}

export async function evidenceBlob(path) {
  const bearer = await token();
  const response = await fetch(path, { headers: { Authorization: `Bearer ${bearer}` } });
  if (!response.ok) throw new Error('Could not open this evidence.');
  return URL.createObjectURL(await response.blob());
}

export async function initSession() {
  state.config = await api('/api/config');
  if (state.config.demo) session = sessionStorage.getItem('floodsense-demo');
  else {
    const { createClient } = await import('@supabase/supabase-js');
    authClient = createClient(state.config.supabase_url, state.config.supabase_key);
    authClient.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT' && state.actor) {
        state.actor = null;
        window.dispatchEvent(new Event('session-updated'));
      }
    });
  }
  if (await token()) {
    try { await syncActor(); }
    catch (error) { toast(error.message); }
  }
}

export async function syncActor() {
  state.actor = await api('/api/auth/me');
  return state.actor;
}

export async function signIn(fields, create) {
  if (state.config.demo) {
    const result = await api('/api/auth/demo', { method: 'POST', body: fields });
    session = result.access_token;
    sessionStorage.setItem('floodsense-demo', session);
  } else {
    const { email, password, name } = fields;
    const { data, error } = create ? await authClient.auth.signUp({ email, password,
      options: { data: { display_name: name }, emailRedirectTo: state.config.public_origin } }) :
      await authClient.auth.signInWithPassword({ email, password });
    if (error) throw error;
    if (!data.session) return null;
  }
  return syncActor();
}

export async function signOut() {
  if (state.config.demo) {
    await api('/api/auth/demo', { method: 'DELETE' }).catch(() => {});
    sessionStorage.removeItem('floodsense-demo');
    session = null;
  } else {
    const { error } = await authClient.auth.signOut({ scope: 'local' });
    if (error) throw error;
  }
  state.actor = null;
  window.dispatchEvent(new Event('session-updated'));
}

export function toast(message) {
  const element = get('#toast');
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 5500);
}

export function modal(title, markup, onClose) {
  const dialog = get('#modal');
  if (!boundDialogs.has(dialog)) {
    dialog.addEventListener('close', event => {
      if (event.currentTarget.open) return;
      cleanup?.();
      cleanup = null;
    });
    boundDialogs.add(dialog);
  }
  cleanup?.();
  cleanup = onClose;
  get('#modal-content').innerHTML = `
    <div class="modal-heading"><h2 id="modal-title">${escape(title)}</h2>
      <button type="button" class="icon-button" data-close aria-label="Close dialog">${icon('x')}</button></div>
    ${markup}`;
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  drawIcons();
  return dialog;
}

export function showError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}
