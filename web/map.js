import { api, badge, community, date, drawIcons, escape, get, icon, label, relative, road, shortId } from './client.js';

const home = [24.868, 67.063];
const layers = {
  active: ['active', 'assigned', 'in_progress', 'awaiting_verification'],
  older: ['needs_confirmation', 'stale'],
  resolved: ['resolved'],
};
let layer = 'active';
let activeId;
let all = [];
let map;
let markers;
let refreshRequest = 0;

function appearance(item) {
  if (item.status === 'resolved') return 'resolved';
  return layers.older.includes(item.status) ? 'unknown' : item.visual_severity;
}

export function startMap() {
  if (map) {
    map.invalidateSize();
    return;
  }
  const L = window.L;
  map = L.map('map', { zoomControl: false, minZoom: 10, maxZoom: 19 })
    .setView(home, 12);
  map.attributionControl.setPrefix(false);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.createPane('context');
  map.getPane('context').style.zIndex = 150;
  const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    referrerPolicy: 'strict-origin-when-cross-origin',
  }).addTo(map);
  const tiles = map.getPane('tilePane');
  let tilesLoaded = 0;
  osm.on('tileload', () => {
    if (++tilesLoaded > 2) tiles.classList.add('tiles-visible');
  });
  osm.on('loading', () => { tilesLoaded = 0; });
  fetch('/karachi-context.json').then(response => {
    if (!response.ok) return null;
    return response.json();
  }).then(data => {
    if (!data) return;
    L.geoJSON(data, {
      pane: 'context', interactive: false,
      style: feature => {
        const kind = feature.properties.kind;
        if (kind === 'sea') return { fillColor: '#c7e0e0', fillOpacity: 1, stroke: false };
        if (kind === 'coastline' || kind === 'river' || kind === 'canal') return { color: '#90c0c4', weight: 1.5, opacity: 0.8 };
        const major = ['motorway', 'trunk'].includes(kind);
        return { color: major ? '#d5bc91' : kind === 'primary' ? '#fcfaf5' : '#fdfdf8', weight: major ? 3.2 : 2.2, opacity: 0.94 };
      },
      pointToLayer: (feature, latLng) => L.marker(latLng, {
        pane: 'context', interactive: false, keyboard: false, icon: L.divIcon({
          className: 'context-label', html: escape(feature.properties.name), iconSize: [120, 16], iconAnchor: [60, 8],
        }),
      }),
    }).addTo(map);
  }).catch(() => {});
  markers = L.layerGroup().addTo(map);
  map.on('click', event => {
    if (event.originalEvent.target.closest('.leaflet-control')) return;
    if (activeId) selectIncident(null);
  });
  get('#map-reset').addEventListener('click', () => {
    selectIncident(null);
    map.setView(home, 12);
  });
  get('#map-tabs').addEventListener('click', event => {
    const button = event.target.closest('[data-layer]');
    if (!button) return;
    layer = button.dataset.layer;
    render();
  });
  for (const selector of ['#search', '#severity', '#time-filter']) get(selector).addEventListener('input', render);
  get('#incident-list').addEventListener('click', event => {
    const button = event.target.closest('[data-id]');
    if (button) selectIncident(button.dataset.id, true);
  });
}

export async function refreshMap() {
  const request = ++refreshRequest;
  try {
    const result = await api('/api/incidents');
    if (request !== refreshRequest) return;
    all = result.features.map(feature => feature.properties);
    render();
  } catch (error) {
    if (request !== refreshRequest) return;
    get('#incident-list').innerHTML = '<p class="empty">Incidents could not load.</p>';
    const button = document.createElement('button');
    button.className = 'button secondary map-retry';
    button.textContent = 'Retry';
    button.addEventListener('click', refreshMap);
    get('#incident-list').append(button);
  }
}

function selectIncident(id, pan = false) {
  activeId = id;
  render();
  const item = id && all.find(entry => entry.id === id);
  if (item && pan) map.panTo([item.latitude, item.longitude], { animate: true, duration: 0.3 });
}

export function openIncident(id, status) {
  const target = all.find(item => item.id === id);
  const selectedStatus = target?.status || status;
  layer = Object.keys(layers).find(key => layers[key].includes(selectedStatus)) || 'active';
  get('#search').value = '';
  get('#severity').value = '';
  get('#time-filter').value = '';
  selectIncident(id, true);
}

function render() {
  const now = Date.now();
  const query = get('#search').value.trim().toLowerCase();
  const severity = get('#severity').value;
  const within = Number(get('#time-filter').value);
  const active = all.filter(item => layers.active.includes(item.status));
  get('#total-active').textContent = active.length;
  get('#total-confirmed').textContent = active.filter(item => item.community_confirmation.independent_report_count > 1).length;
  get('#total-older').textContent = all.filter(item => layers.older.includes(item.status)).length;
  const visible = all.filter(item => layers[layer].includes(item.status) &&
    (!severity || item.visual_severity === severity) &&
    (!within || now - new Date(item.last_evidence_at) <= within * 60_000) &&
    (!query || [item.road_name, item.area].some(value => value?.toLowerCase().includes(query))));
  document.querySelectorAll('[data-layer]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.layer === layer)));
  get('#shown-count').textContent = visible.length;
  if (!visible.some(item => item.id === activeId)) activeId = null;
  const list = get('#incident-list');
  const focused = list.contains(document.activeElement) ? document.activeElement?.dataset.id : null;
  list.innerHTML = visible.length ? visible.map(item => `
    <button class="incident-row" type="button" data-id="${item.id}" aria-pressed="${item.id === activeId}">
      <span class="incident-icon ${appearance(item)}">${icon(item.status === 'resolved' ? 'check' : 'waves')}</span>
      <span class="incident-copy">
        <span class="incident-name">${escape(road(item))}</span>
        <span class="incident-area">${escape(item.area || 'Karachi')} <span aria-hidden="true">·</span> <time title="${date(item.last_evidence_at)}">${relative(item.last_evidence_at)}</time></span>
        <span class="incident-community">${icon(item.community_confirmation.independent_report_count > 1 ? 'users-round' : 'user-round')}${community(item)}</span>
      </span>
      <span class="severity-text ${appearance(item)}">${item.status === 'resolved' || layers.older.includes(item.status) ? label(item.status) : label(item.visual_severity)}</span>
    </button>`).join('') : `<div class="empty list-empty">${icon('map-pin-off')}<p>${query || severity || within ? 'No incidents match these filters.' : layer === 'active' ? 'No recent reports available.' : 'No incidents in this layer.'}</p></div>`;
  if (focused) list.querySelector(`[data-id="${focused}"]`)?.focus({ preventScroll: true });
  if (markers) {
    markers.clearLayers();
    for (const item of visible) {
      const chosen = activeId === item.id;
      const marker = window.L.marker([item.latitude, item.longitude], {
        icon: window.L.divIcon({
          className: 'flood-marker', iconSize: [39, 39], iconAnchor: [19, 19],
          html: `<span class="marker-bubble ${appearance(item)} ${chosen ? 'chosen' : ''}">${icon(item.status === 'resolved' ? 'check' : 'waves')}</span>`,
        }),
        title: road(item), alt: road(item), riseOnHover: true, zIndexOffset: chosen ? 1000 : 0, bubblingMouseEvents: false,
      }).addTo(markers);
      marker.getElement()?.setAttribute('aria-label', road(item));
      marker.on('click', () => selectIncident(item.id));
    }
  }
  renderDetail(visible.find(item => item.id === activeId));
  drawIcons();
}

function renderDetail(item) {
  const element = get('#map-detail');
  element.hidden = !item;
  if (!item) return;
  element.innerHTML = `
    <div class="detail-heading"><div><div class="small-label">${escape(item.area || 'Karachi')} · <span title="${item.id}">#${shortId(item.id)}</span></div>
      <h3>${escape(road(item))}</h3></div><button class="icon-button" type="button" data-close-detail aria-label="Close incident details">${icon('x')}</button></div>
    ${item.latest_photo_url ? `<img class="public-photo" src="${item.latest_photo_url}" alt="Latest community photo for this incident">` : ''}
    <dl class="detail-values">
      <div><dt>Official status</dt><dd>${badge(item.status)}</dd></div>
      <div><dt>Community support</dt><dd>${community(item)}</dd></div>
      <div><dt>Latest evidence</dt><dd>${date(item.last_evidence_at)}</dd></div>
      <div><dt>Visual severity</dt><dd>${label(item.visual_severity)}</dd></div>
      <div><dt>Image assessment</dt><dd>${item.ai.assessment === 'yes' ? 'Visible waterlogging likely' : item.ai.assessment === 'no' ? 'No visible waterlogging' : 'Unclear'}${item.ai.needs_review ? ' · Review needed' : ''}</dd></div>
    </dl>
    ${item.ai.conflict ? '<p class="callout">Conflicting evidence is awaiting review.</p>' : ''}
    ${layers.older.includes(item.status) ? '<p class="callout">Current road conditions are unknown.</p>' : ''}
    ${item.is_sample ? '<p class="small-label">Illustrative demo incident</p>' : ''}`;
  element.querySelector('[data-close-detail]').addEventListener('click', () => selectIncident(null));
}
