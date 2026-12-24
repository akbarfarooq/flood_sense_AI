'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Camera, Check, Clock3, Info, LocateFixed, MapPin, MapPinOff, Search, SlidersHorizontal, UserRound, UsersRound, Waves, X } from 'lucide-react';
import { api, community, date, label, relative, road, shortId } from '../web/client.js';
import { useFloodSense } from './floodsense-provider.jsx';
import { MapCanvas, markerTone } from './map-canvas.jsx';

const layers = {
  active: ['active', 'assigned', 'in_progress', 'awaiting_verification'],
  older: ['needs_confirmation', 'stale'],
  resolved: ['resolved'],
};
const severities = ['severe', 'moderate', 'low', 'unknown'];

function Stat({ id, title, value, tone, Icon }) {
  return (
    <div className="stat">
      <div className={`stat-icon ${tone}`}><Icon aria-hidden="true" /></div>
      <div><div className="stat-label">{title}</div><strong id={id}>{value ?? '–'}</strong></div>
    </div>
  );
}

function IncidentRow({ item, selected, onSelect }) {
  const resolved = item.status === 'resolved';
  const older = layers.older.includes(item.status);
  const tone = markerTone(item);
  return (
    <button className="incident-row" type="button" data-id={item.id} aria-pressed={selected} onClick={() => onSelect(item)}>
      <span className={`incident-icon ${tone}`}>{resolved ? <Check aria-hidden="true" /> : <Waves aria-hidden="true" />}</span>
      <span className="incident-copy">
        <span className="incident-name">{road(item)}</span>
        <span className="incident-area">
          {item.area || 'Karachi'} <span aria-hidden="true">·</span>{' '}
          <time title={date(item.last_evidence_at)}>{relative(item.last_evidence_at)}</time>
        </span>
        <span className="incident-community">
          {item.community_confirmation.independent_report_count > 1 ? <UsersRound aria-hidden="true" /> : <UserRound aria-hidden="true" />}
          {community(item)}
        </span>
      </span>
      <span className={`severity-text ${tone}`}>{label(resolved || older ? item.status : item.visual_severity)}</span>
    </button>
  );
}

function IncidentDetail({ item, onClose }) {
  if (!item) return null;
  const assessment = { yes: 'Visible waterlogging likely', no: 'No visible waterlogging', unclear: 'Unclear' };
  return (
    <section className="map-detail" id="map-detail" aria-label="Selected incident">
      <div className="detail-heading">
        <div>
          <div className="small-label">{item.area || 'Karachi'} · <span title={item.id}>#{shortId(item.id)}</span></div>
          <h3>{road(item)}</h3>
        </div>
        <button className="icon-button" type="button" data-close-detail aria-label="Close incident details" onClick={onClose}><X aria-hidden="true" /></button>
      </div>
      {item.latest_photo_url && <img className="public-photo" src={item.latest_photo_url} alt="Latest community photo for this incident" />}
      <dl className="detail-values">
        <div><dt>Official status</dt><dd><span className="badge" data-status={item.status}>{label(item.status)}</span></dd></div>
        <div><dt>Community support</dt><dd>{community(item)}</dd></div>
        <div><dt>Latest evidence</dt><dd>{date(item.last_evidence_at)}</dd></div>
        <div><dt>Visual severity</dt><dd>{label(item.visual_severity)}</dd></div>
        <div><dt>Image assessment</dt><dd>{assessment[item.ai.assessment] || 'Unclear'}{item.ai.needs_review && ' · Review needed'}</dd></div>
      </dl>
      {item.ai.conflict && <p className="callout">Conflicting evidence is awaiting review.</p>}
      {layers.older.includes(item.status) && <p className="callout">Current road conditions are unknown.</p>}
      {item.is_sample && <p className="small-label">Illustrative demo incident</p>}
    </section>
  );
}

export function FloodMap({ initialIncident }) {
  const { config } = useFloodSense();
  const control = useRef(null);
  const [items, setItems] = useState(null);
  const [error, setError] = useState(false);
  const [layer, setLayer] = useState('active');
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState('');
  const [within, setWithin] = useState('');
  const handledLink = useRef(null);
  const currentRequest = useRef(null);

  const refresh = useCallback(async () => {
    currentRequest.current?.abort();
    const request = new AbortController();
    currentRequest.current = request;
    try {
      const result = await api('/api/incidents', { signal: request.signal });
      setItems(result.features.map(feature => feature.properties));
      setError(false);
    } catch (problem) {
      if (problem.name !== 'AbortError') setError(true);
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(() => { if (!document.hidden) refresh(); }, 30_000);
    return () => {
      clearInterval(timer);
      currentRequest.current?.abort();
    };
  }, [refresh]);

  useEffect(() => {
    if (!initialIncident) {
      handledLink.current = null;
      return;
    }
    if (handledLink.current === initialIncident) return;
    const item = items?.find(row => row.id === initialIncident);
    if (!item) return;
    handledLink.current = initialIncident;
    setQuery('');
    setSeverity('');
    setWithin('');
    setLayer(Object.keys(layers).find(key => layers[key].includes(item.status)) || 'active');
    setSelected(item.id);
  }, [initialIncident, items]);

  const active = items?.filter(item => layers.active.includes(item.status));
  const older = items?.filter(item => layers.older.includes(item.status));
  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return (items || []).filter(item => layers[layer].includes(item.status) &&
      (!severity || item.visual_severity === severity) &&
      (!within || Date.now() - new Date(item.last_evidence_at) <= Number(within) * 60_000) &&
      (!search || [item.road_name, item.area].some(value => value?.toLowerCase().includes(search))));
  }, [items, layer, query, severity, within]);
  const selectedItem = visible.find(item => item.id === selected);
  const empty = query || severity || within ? 'No incidents match these filters.' :
    layer === 'active' ? 'No recent reports available.' : 'No incidents in this layer.';
  const stopSelection = () => setSelected(null);
  const onSelectList = item => setSelected(item.id);

  return (
    <section id="map-view" aria-labelledby="map-title">
      <div className="hero">
        <div>
          <div className="location-label"><MapPin aria-hidden="true" /> KARACHI, PAKISTAN</div>
          <h1 id="map-title">Karachi flood map</h1>
          <p>Community reports of waterlogged roads and the latest response status.</p>
        </div>
        {config?.demo && <div className="mode-pill" id="data-mode"><span /> Demo data</div>}
      </div>
      <div className="stats" aria-label="Incident overview">
        <Stat id="total-active" title="Active incidents" value={active?.length} tone="orange" Icon={Waves} />
        <Stat id="total-confirmed" title="Community-confirmed" value={active?.filter(item => item.community_confirmation.independent_report_count > 1).length} tone="green" Icon={UsersRound} />
        <Stat id="total-older" title="Aging evidence" value={older?.length} tone="sand" Icon={Clock3} />
      </div>
      <div className="map-panel">
        <aside className="incident-panel" aria-label="Incident list">
          <div className="panel-header">
            <div className="panel-title"><h2>Road incidents</h2><span className="count-pill" id="shown-count" aria-label="Visible incidents">{visible.length}</span></div>
            <label className="search">
              <Search aria-hidden="true" />
              <input id="search" type="search" value={query} onChange={event => { setQuery(event.target.value); stopSelection(); }}
                placeholder="Search road or area" aria-label="Search road or area" />
            </label>
            <div className="tabs" id="map-tabs" aria-label="Incident layer">
              {Object.keys(layers).map(name => (
                <button key={name} type="button" data-layer={name} aria-pressed={layer === name} onClick={() => { setLayer(name); stopSelection(); }}>{label(name)}</button>
              ))}
            </div>
          </div>
          <div className="incident-list" id="incident-list" aria-live="polite">
            {visible.map(item => <IncidentRow key={item.id} item={item} selected={selected === item.id} onSelect={onSelectList} />)}
            {error ? (
              <>
                <p className="empty">{items ? 'Incidents could not refresh.' : 'Incidents could not load.'}</p>
                <button className="button secondary map-retry" type="button" onClick={refresh}>Retry</button>
              </>
            ) : !items ? <p className="empty">Loading incidents…</p> : !visible.length && (
              <div className="empty list-empty"><MapPinOff aria-hidden="true" /><p>{empty}</p></div>
            )}
          </div>
          <div className="panel-foot"><Info aria-hidden="true" /><p>Conditions change quickly. Roads without recent reports may still be waterlogged.</p></div>
        </aside>
        <div className="map-wrap">
          <MapCanvas items={visible} selected={selectedItem?.id} onSelect={setSelected} controller={control} />
          <div className="map-tools">
            <label className="map-select">
              <SlidersHorizontal aria-hidden="true" />
              <select id="severity" value={severity} onChange={event => { setSeverity(event.target.value); stopSelection(); }} aria-label="Filter by visual severity">
                <option value="">All severities</option>
                {severities.map(value => <option key={value} value={value}>{label(value)}</option>)}
              </select>
            </label>
            <label className="map-select">
              <Clock3 aria-hidden="true" />
              <select id="time-filter" value={within} onChange={event => { setWithin(event.target.value); stopSelection(); }} aria-label="Filter by latest evidence time">
                <option value="">Any time</option><option value="60">Past hour</option><option value="360">Past 6 hours</option><option value="1440">Past day</option>
              </select>
            </label>
          </div>
          <button className="map-reset" id="map-reset" type="button" aria-label="Reset to Karachi map view" title="Reset map view"
            onClick={() => { stopSelection(); control.current?.reset(); }}>
            <LocateFixed aria-hidden="true" />
          </button>
          <section className="map-key" aria-label="Visual severity legend">
            <strong>Visual severity</strong>
            <div>{severities.map(value => <span key={value}><b className={`dot ${value}`} />{label(value)}</span>)}</div>
          </section>
          <IncidentDetail item={selectedItem} onClose={stopSelection} />
        </div>
      </div>
      <div className="map-footer">
        <span><Camera aria-hidden="true" /> Severity is estimated from photos.</span>
        <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Report a map issue <ArrowUpRight aria-hidden="true" /></a>
      </div>
    </section>
  );
}
