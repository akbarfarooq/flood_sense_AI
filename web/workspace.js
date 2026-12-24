import { api, badge, community, date, drawIcons, escape, evidenceBlob, get, icon, label, modal, relative, road, shortId, showError, state, toast } from './client.js';
import { captureReport } from './capture.js';

let tab = 'incidents';
let selected;
let intent = 0;
let overview;
let detail;
let queue;
let users;
let activity;
let reportsRequest = 0;

function evidenceMarkup(row, proof = false) {
  const ai = row.ai_result;
  const photo = row.photo_url ? `<button class="button quiet" type="button" data-photo="${escape(row.photo_url)}">${icon('image')} View original photo</button>` : '';
  const flags = proof ? (row.location_ok ? 'Within configured GPS limits' : 'Location needs review') :
    (row.grouping_reason || row.moderation_reason || 'Grouping recorded');
  return `
    <div class="evidence-head"><div><strong>${proof ? 'After-repair evidence' : escape(road(row))}</strong>
      <span class="field-note">#${shortId(row.id)} · ${date(row.submitted_at)}</span></div>
      ${badge(proof ? row.review_status : row.moderation_status)}</div>
    ${photo}
    <dl class="facts">
      <div><dt>Location</dt><dd>${row.latitude.toFixed(5)}, ${row.longitude.toFixed(5)} (±${Math.round(row.gps_accuracy_m)} m)</dd></div>
      ${proof ? `<div><dt>Distance from incident</dt><dd>${Math.round(row.location_distance_m)} m · ${flags}</dd></div>` :
        `<div><dt>Moderation and grouping</dt><dd>${escape(flags)}${row.contributes ? ' · Contributes to current count' : ''}</dd></div>`}
      <div><dt>AI assessment</dt><dd>${escape(ai ? `${label(ai.waterlogging_detected)} · ${label(ai.visual_severity)} · ${Math.round(ai.confidence * 100)}% confidence` :
        row.ai_error || label(row.ai_status))}</dd></div>
      ${ai ? `<div><dt>Image notes</dt><dd>${escape(ai.reason)}${ai.requires_human_review ? ' · Human review requested' : ''}</dd></div>` : ''}
      ${row.ai_model ? `<div><dt>Model</dt><dd>${escape(row.ai_model)} · ${date(row.ai_processed_at)} · ${row.ai_duration_ms ?? '–'} ms</dd></div>` : ''}
      ${row.work_note ? `<div><dt>Work note</dt><dd>${escape(row.work_note)}</dd></div>` : ''}
      ${row.review_note ? `<div><dt>Review decision</dt><dd>${escape(row.review_note)}</dd></div>` : ''}
    </dl>`;
}

async function openPhoto(url) {
  try {
    const source = await evidenceBlob(url);
    modal('Original evidence', `<img class="evidence-image" src="${source}" alt="Original submitted evidence">`, () => URL.revokeObjectURL(source));
  } catch (error) { toast(error.message); }
}

export async function loadReports({ showIncident } = {}) {
  const request = ++reportsRequest;
  const element = get('#reports-view');
  if (!element) return;
  element.innerHTML = `<div class="hero workspace-hero"><div><h1>My reports</h1><p>Track your submitted evidence and its review status.</p></div>
    <button class="button secondary" type="button" data-refresh>${icon('refresh-cw')} Refresh</button></div>
    <div class="surface"><p class="empty">Loading your reports…</p></div>`;
  element.querySelector('[data-refresh]').onclick = () => loadReports({ showIncident });
  drawIcons();
  try {
    const reports = await api('/api/reports');
    if (request !== reportsRequest || state.view !== 'reports') return;
    const surface = element.querySelector('.surface');
    surface.innerHTML = reports.length ? reports.map(row => `<article class="evidence-card">${evidenceMarkup(row)}
      ${row.incident_id && row.moderation_status === 'accepted' ? `<button type="button" class="button secondary" data-incident="${row.incident_id}">${icon('map-pin')} View incident</button>` : ''}
      </article>`).join('') : '<p class="empty">Your submitted reports will appear here.</p>';
    surface.onclick = event => {
      const photo = event.target.closest('[data-photo]');
      const incident = event.target.closest('[data-incident]');
      if (photo) openPhoto(photo.dataset.photo);
      if (incident) showIncident?.(incident.dataset.incident);
    };
    drawIcons();
  } catch (error) { if (request === reportsRequest) element.querySelector('.surface').textContent = error.message; }
}

function metric(text, count) {
  return `<div class="workspace-metric"><span>${text}</span><strong>${count}</strong></div>`;
}

function incidentButton(item) {
  return `<button class="workspace-item" type="button" data-select="${item.id}" aria-pressed="${selected === item.id}">
    <span><strong>${escape(road(item))}</strong><small>${escape(item.area || 'Karachi')} · ${relative(item.last_evidence_at)}</small></span>
    ${badge(item.status)}</button>`;
}

function chooseOptions(items, value, name, placeholder) {
  return `<option value="">${placeholder}</option>${items.map(item => `<option value="${escape(item[value])}">${escape(name(item))}</option>`).join('')}`;
}

function actionForm({ title, summary = '', fields = '', method = 'PATCH', path, button = 'Save decision', allowNoReason = false }) {
  const box = modal(title, `${summary ? `<p class="modal-intro">${escape(summary)}</p>` : ''}
    <form class="form">
      ${fields}
      ${allowNoReason ? '' : '<label>Reason<textarea name="reason" rows="3" maxlength="450" required></textarea></label>'}
      <p class="error" role="alert" hidden></p>
      <button class="button primary wide" type="submit">${escape(button)}</button>
    </form>`);
  const form = box.querySelector('form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = form.querySelector('button');
    submit.disabled = true;
    showError(form.querySelector('.error'), '');
    try {
      await api(path, { method, body: Object.fromEntries(new FormData(form)) });
      box.close();
      toast('Decision saved.');
      await loadWorkspace();
    } catch (error) {
      showError(form.querySelector('.error'), error.message);
    } finally { submit.disabled = false; }
  });
}

function reportActions(row) {
  return `<div class="action-row">
    ${row.incident_id && row.moderation_status !== 'accepted' ? `<button class="button secondary" type="button" data-action="accept-report" data-id="${row.id}">Accept</button>` : ''}
    ${row.moderation_status !== 'rejected' ? `<button class="button secondary" type="button" data-action="reject-report" data-id="${row.id}">Reject</button>` : ''}
    <button class="button secondary" type="button" data-action="group-report" data-id="${row.id}">${row.incident_id ? 'Move or split' : 'Place in incident'}</button>
    ${state.config.ai_configured && row.ai_status === 'failed' && row.photo_url ? `<button class="button secondary" type="button" data-action="retry-report" data-id="${row.id}">Retry AI</button>` : ''}
  </div>`;
}

function proofActions(row) {
  return `<div class="action-row">
    ${row.review_status === 'pending' ? `<button class="button secondary" type="button" data-action="approve-proof" data-id="${row.id}">Approve resolution</button>
      <button class="button secondary" type="button" data-action="reject-proof" data-id="${row.id}">Reject proof</button>` : ''}
    ${state.config.ai_configured && row.ai_status === 'failed' ? `<button class="button secondary" type="button" data-action="retry-proof" data-id="${row.id}">Retry AI</button>` : ''}
  </div>`;
}

function renderDetail(admin) {
  if (!detail) return '<p class="empty">Select an incident to review its evidence.</p>';
  const { incident, reports, resolution_submissions: proofs, history, audit } = detail;
  const status = incident.workflow_status;
  const assignable = ['active', 'assigned', 'in_progress'].includes(status) && incident.last_evidence_at;
  const approval = proofs.find(proof => proof.episode === incident.episode && proof.review_status === 'pending');
  const recommendation = approval?.ai_result?.is_road_scene && approval.ai_result.waterlogging_detected === 'no' &&
    approval.ai_result.image_quality === 'good' && approval.ai_result.confidence >= 0.75 &&
    !approval.ai_result.requires_human_review && approval.location_ok;
  return `<div class="workspace-detail-header">
    <div class="small-label">${escape(incident.area || 'Karachi')} · <span title="${incident.id}">#${shortId(incident.id)}</span></div>
    <div class="section-heading"><h2>${escape(road(incident))}</h2>${badge(incident.status)}</div>
    <p class="field-note">${incident.latitude.toFixed(5)}, ${incident.longitude.toFixed(5)} · ${community(incident)}</p>
    <p class="field-note">Latest evidence ${date(incident.last_evidence_at)} · ${incident.assigned_team_name ? escape(incident.assigned_team_name) : 'Unassigned'}</p>
    ${incident.workflow_status !== incident.status ? `<p class="field-note">Response workflow ${label(incident.workflow_status)}</p>` : ''}
    ${admin ? `<div class="action-row">
      ${assignable ? '<button class="button primary" type="button" data-action="assign">Assign team</button><button class="button secondary" type="button" data-action="resolve">Record verified resolution</button>' : ''}
      ${status === 'resolved' ? '<button class="button secondary" type="button" data-action="reopen">Reopen incident</button>' : ''}
      ${!['resolved','awaiting_verification'].includes(status) ? '<button class="button secondary" type="button" data-action="merge">Merge incident</button>' : ''}
    </div>` : `<div class="action-row">
      ${status === 'assigned' && !incident.accepted_at ? '<button class="button secondary" type="button" data-action="accepted">Accept assignment</button>' : ''}
      ${status === 'assigned' ? '<button class="button primary" type="button" data-action="in_progress">Start work</button>' : ''}
      ${status === 'in_progress' ? '<button class="button primary" type="button" data-action="capture-proof">Submit after-repair photo</button>' : ''}
    </div>`}
  </div>
  ${proofs.length ? `<h3 class="section-title">Resolution evidence</h3>${approval && admin ? `<p class="callout">${recommendation ?
    'The photo and GPS support a resolution recommendation. Check recency and evidence before approving.' :
    'This submission needs human review. Check the photo, location and latest flood evidence.'}</p>` : ''}
    ${proofs.map(row => `<article class="evidence-card">${evidenceMarkup(row, true)}${admin ? proofActions(row) : ''}</article>`).join('')}` : ''}
  <h3 class="section-title">Citizen evidence</h3>
  ${reports.length ? reports.map(row => `<article class="evidence-card">${evidenceMarkup(row)}${admin ? reportActions(row) : ''}</article>`).join('') : '<p class="empty">No citizen evidence in this incident.</p>'}
  <h3 class="section-title">Status history</h3>
  <ol class="timeline">${history.map(row => `<li><strong>${escape(label(row.new_status))}</strong><span>${date(row.changed_at)}</span><p>${escape(row.reason)}</p></li>`).join('')}</ol>
  ${admin ? `<h3 class="section-title">Audit trail</h3>${auditMarkup(audit)}` : ''}`;
}

function auditMarkup(rows) {
  return rows.length ? `<ol class="timeline">${rows.map(row => `<li><strong>${escape(label(row.action))}</strong> <span>${date(row.created_at)}</span>
    <p>${escape(row.reason)}</p><small>Actor ${row.actor_user_id ? `<span title="${row.actor_user_id}">#${shortId(row.actor_user_id)}</span>` : 'system'}
    · ${escape(label(row.target_type))} #${shortId(row.target_id)}</small></li>`).join('')}</ol>` : '<p class="empty">No audited actions yet.</p>';
}

export function resetWorkspace() {
  intent++;
  tab = 'incidents';
  selected = null;
  overview = detail = queue = users = activity = null;
}

export async function loadWorkspace() {
  const request = ++intent;
  const admin = state.actor?.role === 'admin';
  const element = get('#workspace-view');
  if (!element) return;
  const mode = admin ? 'admin' : 'team';
  const title = admin ? 'Admin workspace' : 'Response workspace';
  const summary = admin ? 'Review evidence, manage assignments and verify resolutions.' : 'Review your assignments and document work completed.';
  element.innerHTML = `<div class="hero workspace-hero"><div><h1>${title}</h1><p>${summary}</p></div>
    <button class="button secondary" type="button" data-action="refresh">${icon('refresh-cw')} Refresh</button></div>
    <div data-work-content><p class="empty">Loading workspace…</p></div>`;
  drawIcons();
  try {
    const data = await Promise.all([
      api(admin ? '/api/admin/overview' : '/api/team/incidents'),
      selected && tab === 'incidents' ? api(`/api/${mode}/incidents/${selected}`).catch(() => null) : null,
      admin && tab === 'review' ? api('/api/admin/reports?status=pending') : null,
      admin && tab === 'accounts' ? api('/api/admin/users') : null,
      admin && tab === 'audit' ? api('/api/admin/audit') : null,
    ]);
    if (request !== intent || state.view !== 'workspace') return;
    [overview, detail, queue, users, activity] = data;
    if (!admin) overview = { incidents: overview };
    const { incidents } = overview;
    const head = admin ? `<div class="workspace-metrics">
      ${metric('Reports', overview.counts.reports)}
      ${metric('Active', incidents.filter(item => item.status === 'active' && item.last_evidence_at).length)}
      ${metric('Assigned / working', incidents.filter(item => ['assigned','in_progress'].includes(item.workflow_status)).length)}
      ${metric('Awaiting verification', incidents.filter(item => item.status === 'awaiting_verification').length)}
      ${metric('Aging evidence', incidents.filter(item => ['needs_confirmation','stale'].includes(item.status)).length)}
      ${metric('Resolved', incidents.filter(item => item.status === 'resolved').length)}
      ${metric('Reports to review', overview.counts.review)}
    </div><div class="workspace-tabs">${[['incidents','Incidents'], ['review','Report review'], ['accounts','Accounts'], ['audit','Audit trail']]
      .map(([id, name]) => `<button class="button ${id === tab ? 'primary' : 'secondary'}" type="button" data-tab="${id}" aria-pressed="${id === tab}">${name}</button>`).join('')}</div>` : '';
    let content;
    if (tab === 'review') {
      content = `<div class="surface"><h2 class="section-title">Reports awaiting review</h2>
        ${queue.length ? queue.map(row => `<article class="evidence-card">${evidenceMarkup(row)}${reportActions(row)}</article>`).join('') :
          '<p class="empty">The report review queue is empty.</p>'}</div>`;
    } else if (tab === 'accounts') {
      content = `<div class="surface"><h2 class="section-title">Application accounts</h2>
        ${users.map(user => `<div class="account-row"><div><strong>${escape(user.name)}</strong><span>${escape(user.email)}</span></div>
          ${badge(user.role)} <button type="button" class="button secondary" data-action="account" data-id="${user.id}" ${user.id === state.actor.id ? 'disabled' : ''}>Edit role</button></div>`).join('')}</div>`;
    } else if (tab === 'audit') {
      content = `<div class="surface"><h2 class="section-title">Recent actions</h2>${auditMarkup(activity)}</div>`;
    } else {
      const ordered = [...incidents].sort((a, b) => Number(b.status === 'awaiting_verification') - Number(a.status === 'awaiting_verification'));
      content = `<div class="workspace-grid">
        <aside class="surface"><h2 class="section-title">${admin ? 'All incidents' : 'Assigned incidents'}</h2>
          <div class="workspace-list">${ordered.length ? ordered.map(incidentButton).join('') : '<p class="empty">No incidents assigned.</p>'}</div></aside>
        <section class="surface">${renderDetail(admin)}</section></div>`;
    }
    element.querySelector('[data-work-content]').innerHTML = head + content;
    drawIcons();
  } catch (error) {
    if (request === intent && state.view === 'workspace') element.querySelector('[data-work-content]').innerHTML = `<p class="error">${escape(error.message)}</p>`;
  }
}

async function runAction(action, id) {
  const current = detail?.incident;
  const incidentBase = current && `/api/admin/incidents/${current.id}`;
  const reportBase = id && `/api/admin/reports/${id}`;
  const proofBase = id && `/api/admin/resolution-submissions/${id}`;
  if (action === 'refresh') return loadWorkspace();
  if (action === 'capture-proof') return captureReport({ incident: current, onSuccess: loadWorkspace });
  if (['accepted','in_progress'].includes(action)) {
    await api(`/api/team/incidents/${current.id}/status`, { method: 'PATCH', body: { status: action } });
    toast(action === 'accepted' ? 'Assignment accepted.' : 'Work marked in progress.');
    return loadWorkspace();
  }
  if (action === 'assign') {
    const options = chooseOptions(overview.teams, 'id', item => item.name, 'Choose a response team');
    return actionForm({ title: 'Assign response team', path: `${incidentBase}/assign`, method: 'POST',
      fields: `<label>Response team<select required name="team_id">${options}</select></label>`, button: 'Assign team' });
  }
  if (action === 'resolve' || action === 'reopen') {
    return actionForm({ title: action === 'resolve' ? 'Record verified resolution' : 'Reopen incident',
      summary: action === 'resolve' ? 'Describe the independent evidence you verified to support resolution.' : 'A reopened incident starts a new reporting episode.',
      path: `${incidentBase}/${action}` });
  }
  if (action === 'merge' || action === 'group-report') {
    const merge = action === 'merge';
    const row = [...(detail?.reports || []), ...(queue || [])].find(item => item.id === id);
    const candidates = overview.incidents.filter(item => item.workflow_status !== 'resolved' &&
      item.id !== (merge ? current.id : row?.incident_id) && (!merge || item.workflow_status !== 'awaiting_verification'));
    const options = chooseOptions(candidates, 'id', item => `${road(item)} (#${shortId(item.id)})`,
      merge ? 'Choose destination incident' : 'Create a separate incident');
    return actionForm({ title: merge ? 'Merge into another incident' : 'Place report in an incident',
      fields: `<label>Destination<select ${merge ? 'required' : ''} name="incident_id">${options}</select></label>`,
      path: merge ? `${incidentBase}/merge` : `${reportBase}/grouping`, method: merge ? 'POST' : 'PATCH' });
  }
  if (['accept-report','reject-report','approve-proof','reject-proof'].includes(action)) {
    const proof = action.endsWith('proof');
    const decision = { 'accept-report': 'accepted', 'reject-report': 'rejected', 'approve-proof': 'approved', 'reject-proof': 'rejected' }[action];
    const title = { 'accept-report': 'Accept report', 'reject-report': 'Reject report', 'approve-proof': 'Approve resolution', 'reject-proof': 'Reject resolution evidence' }[action];
    return actionForm({ title, path: proof ? `${proofBase}/review` : `${reportBase}/moderation`,
      fields: `<input type="hidden" name="decision" value="${decision}">`, button: title });
  }
  if (['retry-report','retry-proof'].includes(action)) {
    const kind = action === 'retry-report' ? 'reports' : 'resolution_submissions';
    await api(`/api/admin/assessment/${kind}/${id}/retry`, { method: 'POST' });
    toast('Image assessment queued.');
    return loadWorkspace();
  }
  if (action === 'account') {
    const user = users.find(person => person.id === id);
    const options = ['citizen','response_team','admin'].map(role =>
      `<option value="${role}" ${user.role === role ? 'selected' : ''}>${label(role)}</option>`).join('');
    return actionForm({ title: 'Change account role', summary: user.email, path: `/api/admin/users/${id}`,
      fields: `<label>Role<select name="role">${options}</select></label>
        <label>Team <span class="optional">For response accounts</span><select name="team_id"><option value="">Choose a response team</option>
        ${overview.teams.map(item => `<option value="${item.id}" ${item.id === user.team_id ? 'selected' : ''}>${escape(item.name)}</option>`).join('')}</select></label>` });
  }
}

export function bindWorkspace(element) {
  const listeners = new AbortController();
  element.addEventListener('click', async event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.dataset.photo) return openPhoto(target.dataset.photo);
    if (target.dataset.tab) {
      tab = target.dataset.tab;
      return loadWorkspace();
    }
    if (target.dataset.select) {
      selected = target.dataset.select;
      return loadWorkspace();
    }
    if (target.dataset.action) {
      target.disabled = true;
      try { await runAction(target.dataset.action, target.dataset.id); }
      catch (error) { toast(error.message); }
      finally { target.disabled = false; }
    }
  }, { signal: listeners.signal });
  return () => listeners.abort();
}
