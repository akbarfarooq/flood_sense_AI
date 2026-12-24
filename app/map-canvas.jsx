'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Waves, createElement } from 'lucide';
import { escape, road } from '../web/client.js';

const home = [24.868, 67.063];

export function markerTone(item) {
  if (item.status === 'resolved') return 'resolved';
  if (['needs_confirmation', 'stale'].includes(item.status)) return 'unknown';
  return item.visual_severity;
}

export function MapCanvas({ items, selected, onSelect, controller }) {
  const host = useRef(null);
  const markers = useRef(new Map());
  const select = useRef(onSelect);
  const [leaflet, setLeaflet] = useState(null);
  select.current = onSelect;

  useEffect(() => {
    const abort = new AbortController();
    let map;
    let observer;
    const markerRegistry = markers.current;

    async function mount() {
      const { default: L } = await import('leaflet');
      if (abort.signal.aborted) return;
      map = L.map(host.current, { zoomControl: false, minZoom: 10, maxZoom: 19 }).setView(home, 12);
      map.attributionControl.setPrefix(false);
      L.control.zoom({ position: 'bottomright' }).addTo(map);
      map.createPane('context').style.zIndex = 150;
      const tiles = map.getPane('tilePane');
      const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        referrerPolicy: 'strict-origin-when-cross-origin',
      });
      let loaded = 0;
      osm.on('loading', () => { loaded = 0; });
      osm.on('tileload', () => {
        if (++loaded > 2) tiles.classList.add('tiles-visible');
      });
      osm.addTo(map);
      map.on('click', event => {
        if (!event.originalEvent.target.closest('.leaflet-control')) select.current(null);
      });
      observer = new ResizeObserver(() => map.invalidateSize());
      observer.observe(host.current);
      controller.current = {
        reset: () => map.setView(home, 12),
      };
      setLeaflet({ L, map });

      try {
        const response = await fetch('/karachi-context.json', { signal: abort.signal });
        if (!response.ok) return;
        const data = await response.json();
        if (abort.signal.aborted) return;
        L.geoJSON(data, {
          pane: 'context', interactive: false,
          style(feature) {
            const kind = feature.properties.kind;
            if (kind === 'sea') return { fillColor: '#c7e0e0', fillOpacity: 1, stroke: false };
            if (['coastline', 'river', 'canal'].includes(kind)) return { color: '#90c0c4', weight: 1.5, opacity: .8 };
            const major = ['motorway', 'trunk'].includes(kind);
            return { color: major ? '#d5bc91' : kind === 'primary' ? '#fcfaf5' : '#fdfdf8', weight: major ? 3.2 : 2.2, opacity: .94 };
          },
          pointToLayer: (feature, latLng) => L.marker(latLng, {
            pane: 'context', interactive: false, keyboard: false,
            icon: L.divIcon({ className: 'context-label', html: escape(feature.properties.name), iconSize: [120, 16], iconAnchor: [60, 8] }),
          }),
        }).addTo(map);
      } catch {
        // Online tiles and incident markers can still render without the local extract.
      }
    }

    void mount();
    return () => {
      abort.abort();
      observer?.disconnect();
      controller.current = null;
      markerRegistry.clear();
      map?.remove();
    };
  }, [controller]);

  useEffect(() => {
    const item = items.find(row => row.id === selected);
    if (item) leaflet?.map.panTo([item.latitude, item.longitude], { animate: true, duration: .3 });
  }, [items, leaflet, selected]);

  useEffect(() => {
    if (!leaflet) return;
    const { L, map } = leaflet;
    const visible = new Set(items.map(item => item.id));
    for (const [id, marker] of markers.current) {
      if (!visible.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    for (const item of items) {
      let marker = markers.current.get(item.id);
      if (!marker) {
        const bubble = document.createElement('span');
        bubble.append(createElement(item.status === 'resolved' ? Check : Waves));
        marker = L.marker([item.latitude, item.longitude], {
          icon: L.divIcon({ className: 'flood-marker', iconSize: [39, 39], iconAnchor: [19, 19], html: bubble }),
          title: road(item), alt: road(item), riseOnHover: true, bubblingMouseEvents: false,
        }).addTo(map);
        marker.getElement().setAttribute('aria-label', road(item));
        marker.on('click', () => select.current(item.id));
        markers.current.set(item.id, marker);
      }
      const markerElement = marker.getElement();
      const chosen = selected === item.id;
      markerElement.firstElementChild.className = `marker-bubble ${markerTone(item)}${chosen ? ' chosen' : ''}`;
      markerElement.setAttribute('aria-pressed', String(chosen));
      marker.setZIndexOffset(chosen ? 1000 : 0);
    }
  }, [items, leaflet, selected]);

  return <div id="map" ref={host} aria-label="Interactive map of road incidents" />;
}
