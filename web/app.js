import { api, drawIcons, escape, get, icon, initSession, modal, showError, signIn, signOut, state, toast } from './client.js';
import { captureReport } from './capture.js';
import { openIncident, refreshMap, startMap } from './map.js';
import { loadReports, loadWorkspace, resetWorkspace } from './workspace.js';

let started = false;

function header() {
  const identity = get('#account-button');
  identity.innerHTML = state.actor ? `${icon('user-round')}<span>${escape(state.actor.name.split(' ')[0])}</span>` :
    `${icon('log-in')}<span>Sign in</span>`;
  get('[data-nav="workspace"]').hidden = !state.actor || state.actor.role === 'citizen';
  get('[data-nav="reports"]').hidden = Boolean(state.actor && state.actor.role !== 'citizen');
  get('#report-button').hidden = Boolean(state.actor && state.actor.role !== 'citizen');
  get('#data-mode').hidden = !state.config?.demo;
  drawIcons();
}

function route() {
  const target = location.hash.slice(1) || 'map';
  const view = ['map', 'reports', 'workspace'].includes(target) ? target : 'map';
  state.view = view;
  for (const page of ['map', 'reports', 'workspace']) {
    get(`#${page}-view`).hidden = page !== view;
    get(`[data-nav="${page}"]`).setAttribute('aria-current', page === view ? 'page' : 'false');
  }
  document.title = `FloodSense AI · ${{ map: 'Karachi flood map', reports: 'My reports', workspace: 'Workspace' }[view]}`;
  if (view === 'map') {
    startMap();
    refreshMap();
    return;
  }
  if (!state.actor) {
    const surface = get(`#${view}-view`);
    surface.innerHTML = `<div class="hero workspace-hero"><div><h1>${view === 'reports' ? 'My reports' : 'Workspace'}</h1>
      <p>Sign in to access this view.</p></div></div><button class="button primary" type="button" data-sign-in>${icon('log-in')} Sign in</button>`;
    surface.querySelector('[data-sign-in]').onclick = () => login();
    drawIcons();
    return;
  }
  if (view === 'workspace' && state.actor.role !== 'citizen') return loadWorkspace();
  if (view === 'reports' && state.actor.role === 'citizen') return loadReports({ showIncident });
  navigate('map');
}

function navigate(page) {
  if (location.hash !== `#${page}`) history.pushState(null, '', `#${page}`);
  route();
}

async function showIncident(id) {
  try {
    const item = await api(`/api/incidents/${id}`);
    navigate('map');
    await refreshMap();
    openIncident(id, item.status);
  } catch (error) {
    toast(error.message === 'Incident not found.' ? 'This report is saved. Its incident is awaiting publishable evidence.' : error.message);
  }
}

function loggedIn(actor, continuation) {
  get('#modal').close();
  resetWorkspace();
  header();
  if (continuation && actor.role === 'citizen') return continuation();
  if (actor.role !== 'citizen') navigate('workspace');
  else route();
}

function login(continuation, create = false) {
  if (!state.config) return toast('The sign-in service is still loading.');
  const demo = state.config.demo;
  const dialog = modal(create && !demo ? 'Create a citizen account' : 'Sign in to FloodSense', demo ? `
    <p class="modal-intro">Choose an account in this local demo.</p>
    <div class="demo-accounts">
      <div class="small-label">Citizens</div>
      <button class="button secondary" type="button" data-account="citizen-a">${icon('user-round')} Ayesha Khan</button>
      <button class="button secondary" type="button" data-account="citizen-b">${icon('user-round')} Hassan Ali</button>
      <button class="button secondary" type="button" data-account="citizen-c">${icon('user-round')} Sara Ahmed</button>
      <div class="small-label">Response and moderation</div>
      <button class="button secondary" type="button" data-account="team">${icon('hard-hat')} Karachi Central Response</button>
      <button class="button secondary" type="button" data-account="team-east">${icon('hard-hat')} Karachi East Response</button>
      <button class="button secondary" type="button" data-account="admin">${icon('shield-check')} Demo administrator</button>
    </div><p class="error" role="alert" hidden></p>` : `
    <form class="form">
      ${create ? '<label>Name<input name="name" autocomplete="name" maxlength="80" required></label>' : ''}
      <label>Email<input name="email" type="email" autocomplete="email" required></label>
      <label>Password<input name="password" type="password" minlength="6" maxlength="128" autocomplete="${create ? 'new-password' : 'current-password'}" required></label>
      <p class="error" role="alert" hidden></p>
      <button class="button primary wide" type="submit">${create ? 'Create account' : 'Sign in'}</button>
    </form>
    <button type="button" class="button quiet" data-toggle>${create ? 'Back to sign in' : 'Create a citizen account'}</button>`);
  const error = dialog.querySelector('.error');
  const buttons = [...dialog.querySelectorAll('[data-account], [type=submit]')];
  async function authenticate(fields) {
    buttons.forEach(button => { button.disabled = true; });
    showError(error, '');
    try {
      const actor = await signIn(fields, create);
      if (actor) loggedIn(actor, continuation);
      else modal('Check your email', '<p class="modal-intro">Follow the confirmation link to activate your FloodSense account.</p>');
    } catch (problem) { showError(error, problem.message); }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  }
  if (demo) buttons.forEach(button => {
    button.onclick = () => authenticate({ account: button.dataset.account });
  });
  else {
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      authenticate(Object.fromEntries(new FormData(event.currentTarget)));
    };
    dialog.querySelector('[data-toggle]').onclick = () => login(continuation, !create);
  }
}

function report() {
  if (!state.actor) return login(report);
  if (state.actor.role !== 'citizen') return toast('Sign in as a citizen to submit a road report.');
  captureReport({ onSuccess: () => navigate('reports') });
}

get('#report-button').onclick = report;
get('#account-button').onclick = () => {
  if (!state.actor) return login();
  const dialog = modal('Your account', `<p class="modal-intro">${escape(state.actor.name)}<br>${escape(state.actor.email)}</p>
    <p class="error" role="alert" hidden></p>
    <button class="button secondary" type="button" data-sign-out>${icon('log-out')} Sign out</button>`);
  dialog.querySelector('[data-sign-out]').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await signOut(); dialog.close(); }
    catch (problem) { showError(dialog.querySelector('.error'), problem.message); }
    finally { button.disabled = false; }
  };
};

window.addEventListener('session-updated', () => {
  resetWorkspace();
  header();
  navigate('map');
});
window.addEventListener('hashchange', () => { if (started) route(); });

try { await initSession(); }
catch (error) { toast(error.message); }
header();
started = true;
route();
setInterval(() => { if (!document.hidden && state.view === 'map') refreshMap(); }, 30_000);
