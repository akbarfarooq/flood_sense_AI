import { escape, icon, modal, showError, signIn, signOut, state, toast } from './client.js';

export function openLogin(onAuth, create = false) {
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
      if (actor) onAuth(actor);
      else modal('Check your email', '<p class="modal-intro">Follow the confirmation link to activate your FloodSense account.</p>');
    } catch (problem) {
      showError(error, problem.message);
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }
  if (demo) buttons.forEach(button => {
    button.onclick = () => authenticate({ account: button.dataset.account });
  });
  else {
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      authenticate(Object.fromEntries(new FormData(event.currentTarget)));
    };
    dialog.querySelector('[data-toggle]').onclick = () => openLogin(onAuth, !create);
  }
}

export function openAccount(actor) {
  const dialog = modal('Your account', `<p class="modal-intro">${escape(actor.name)}<br>${escape(actor.email)}</p>
    <p class="error" role="alert" hidden></p>
    <button class="button secondary" type="button" data-sign-out>${icon('log-out')} Sign out</button>`);
  dialog.querySelector('[data-sign-out]').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await signOut(); dialog.close(); }
    catch (problem) { showError(dialog.querySelector('.error'), problem.message); }
    finally { button.disabled = false; }
  };
}
