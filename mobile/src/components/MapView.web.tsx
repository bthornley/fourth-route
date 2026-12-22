import React, { useRef, useEffect, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { track } from '@vercel/analytics';
import { Camera, CameraLocation, CameraOverviewCluster, CameraCategory, API_BASE, fetchCameraAgency, fetchCameraOverview, fetchMomentumHeatmap, MomentumHotspot, verifyCamera, CameraAgencyTransparency } from '../services/api';
import { classifySharingPartners, getVendorEcosystemNote } from '../utils/networkIntelligence';
import { buildTicketContestPacket, downloadTextFile } from '../utils/defensePackets';

const CATEGORY_COLOR_EXPR: any = [
  'match',
  ['coalesce', ['get', 'camera_category'], 'alpr'],
  'speed', '#f59e0b',
  'red_light', '#a855f7',
  '#E74C3C',
];

interface Props {
  privacyLine: [number, number][];
  standardLine: [number, number][];
  cameras: (Camera | CameraLocation)[];
  onMapLongPress?: (lat: number, lon: number) => void;
  flyTo?: { lng: number; lat: number; zoom: number; fitAll?: boolean };
  userLocation?: { lat: number; lon: number } | null;
  visibleCategories?: Record<CameraCategory, boolean>;
  showMomentumHeat?: boolean;
}

const DEFAULT_CENTER: [number, number] = [-104.0, 40.0];
const DEFAULT_ZOOM = 2.2;
const DETAIL_ZOOM_THRESHOLD = 7.5;

const COMPASS_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;

function appendGroundCheckWidget(
  parent: HTMLElement,
  cameraId: number | string | undefined,
  meta?: Partial<CameraAgencyTransparency> | null,
) {
  const numericId = Number(cameraId);
  if (!Number.isFinite(numericId) || numericId <= 0) return;

  const storageKey = `fr_ground_check_${numericId}`;
  let savedVote: string | null = null;
  try {
    savedVote = window.localStorage.getItem(storageKey);
  } catch {}

  const box = document.createElement('div');
  box.style.background = '#f8fafc';
  box.style.border = '1px solid #cbd5e1';
  box.style.borderRadius = '6px';
  box.style.padding = '6px 8px';
  box.style.marginTop = '6px';
  box.style.marginBottom = '6px';

  const top = document.createElement('div');
  top.style.display = 'flex';
  top.style.justifyContent = 'space-between';
  top.style.alignItems = 'center';
  top.style.gap = '6px';
  top.style.marginBottom = '5px';

  const title = document.createElement('div');
  title.style.fontSize = '10px';
  title.style.fontWeight = '700';
  title.style.color = '#334155';
  title.textContent = 'Ground Check (Live Hardware Status)';

  const metaEl = document.createElement('div');
  metaEl.style.fontSize = '9.5px';
  metaEl.style.fontWeight = '600';

  const vCount = Number(meta?.verification_count ?? 0);
  const rVotes = Number(meta?.removal_votes ?? 0);
  if (rVotes >= 3) {
    metaEl.style.color = '#b91c1c';
    metaEl.textContent = `⚠ ${rVotes} flagged removed`;
  } else if (vCount > 0) {
    metaEl.style.color = '#15803d';
    metaEl.textContent = `✓ ${vCount} verified`;
  } else {
    metaEl.style.color = '#64748b';
    metaEl.textContent = 'Unverified pin';
  }

  top.appendChild(title);
  top.appendChild(metaEl);
  box.appendChild(top);

  const btnRow = document.createElement('div');
  btnRow.style.display = 'flex';
  btnRow.style.gap = '5px';

  const makeActionBtn = (label: string, bg: string, fg: string, border: string) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.style.flex = '1';
    btn.style.padding = '4px 6px';
    btn.style.borderRadius = '5px';
    btn.style.border = `1px solid ${border}`;
    btn.style.background = bg;
    btn.style.color = fg;
    btn.style.fontSize = '10px';
    btn.style.fontWeight = '700';
    btn.style.cursor = 'pointer';
    btn.textContent = label;
    return btn;
  };

  const activeBtn = makeActionBtn('✓ Still Here', '#ecfdf5', '#065f46', '#6ee7b7');
  const removedBtn = makeActionBtn('✕ Removed', '#fef2f2', '#991b1b', '#fca5a5');
  btnRow.appendChild(activeBtn);
  btnRow.appendChild(removedBtn);
  box.appendChild(btnRow);

  const msgEl = document.createElement('div');
  msgEl.style.fontSize = '9.5px';
  msgEl.style.color = '#475569';
  msgEl.style.marginTop = '4px';
  msgEl.style.display = savedVote ? 'block' : 'none';
  if (savedVote) {
    msgEl.textContent =
      savedVote === 'removed'
        ? '✓ You flagged this pin as removed.'
        : '✓ Verified active from this device.';
  }
  box.appendChild(msgEl);

  const dirWrap = document.createElement('div');
  dirWrap.style.display = 'none';
  dirWrap.style.marginTop = '5px';
  const dirLabel = document.createElement('div');
  dirLabel.style.fontSize = '9.5px';
  dirLabel.style.color = '#475569';
  dirLabel.style.marginBottom = '3px';
  dirLabel.textContent = 'Optional: which way does the lens point?';
  dirWrap.appendChild(dirLabel);

  const dirGrid = document.createElement('div');
  dirGrid.style.display = 'flex';
  dirGrid.style.flexWrap = 'wrap';
  dirGrid.style.gap = '3px';
  COMPASS_DIRS.forEach((d) => {
    const dBtn = document.createElement('button');
    dBtn.type = 'button';
    dBtn.textContent = d;
    dBtn.style.padding = '2px 5px';
    dBtn.style.fontSize = '9.5px';
    dBtn.style.fontWeight = '700';
    dBtn.style.borderRadius = '4px';
    dBtn.style.border = '1px solid #94a3b8';
    dBtn.style.background = '#ffffff';
    dBtn.style.color = '#0f172a';
    dBtn.style.cursor = 'pointer';
    dBtn.addEventListener('click', async () => {
      dirWrap.style.display = 'none';
      msgEl.style.display = 'block';
      msgEl.textContent = `✓ Saved facing ${d} — thank you!`;
      try {
        await verifyCamera(numericId, { status: 'still_active', facing_direction: d });
      } catch {}
    });
    dirGrid.appendChild(dBtn);
  });
  dirWrap.appendChild(dirGrid);
  box.appendChild(dirWrap);

  const submitVote = async (status: 'still_active' | 'removed') => {
    activeBtn.disabled = true;
    removedBtn.disabled = true;
    msgEl.style.display = 'block';
    msgEl.textContent = 'Saving ground check…';
    try {
      const res = await verifyCamera(numericId, { status });
      try {
        window.localStorage.setItem(storageKey, status);
      } catch {}
      try {
        track('camera_ground_check', { status, category: meta?.camera_category || 'alpr' });
      } catch {}
      if (res.removal_votes >= 3) {
        metaEl.style.color = '#b91c1c';
        metaEl.textContent = `⚠ ${res.removal_votes} flagged removed`;
      } else {
        metaEl.style.color = '#15803d';
        metaEl.textContent = `✓ ${res.verification_count} verified`;
      }
      msgEl.textContent = res.message;
      if (status === 'still_active' && (meta?.direction === null || meta?.direction === undefined)) {
        dirWrap.style.display = 'block';
      }
    } catch (err: any) {
      msgEl.textContent = err?.message || 'Unable to save right now.';
      activeBtn.disabled = false;
      removedBtn.disabled = false;
    }
  };

  activeBtn.addEventListener('click', () => submitVote('still_active'));
  removedBtn.addEventListener('click', () => submitVote('removed'));

  parent.appendChild(box);
}

function fitCountryOverview(m: maplibregl.Map, el: HTMLElement, duration = 0) {
  const w = el.clientWidth || 390;
  const h = el.clientHeight || 800;
  const isCompact = w < 640;
  m.fitBounds(
    isCompact ? [[-162, 18], [-64, 64]] : [[-162, 18], [-64, 65]],
    {
      padding: isCompact
        ? { top: Math.min(265, Math.round(h * 0.31)), bottom: Math.min(185, Math.round(h * 0.22)), left: 10, right: 10 }
        : { top: Math.min(210, Math.round(h * 0.26)), bottom: Math.min(115, Math.round(h * 0.14)), left: 32, right: 32 },
      duration,
    },
  );
}

// Lighter map style — easier to read, cameras pop more
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';

export function MapView({
  privacyLine,
  standardLine,
  cameras,
  onMapLongPress,
  flyTo,
  userLocation,
  visibleCategories: controlledCategories,
  showMomentumHeat = false,
}: Props) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const hasTrackedBrowse = useRef(false);
  const momentumLoadedRef = useRef(false);
  const [internalCategories] = useState<Record<CameraCategory, boolean>>({
    alpr: true,
    speed: true,
    red_light: true,
  });
  const visibleCategories = controlledCategories ?? internalCategories;

  // ── Fly to state when selected ─────────────────────────────────────────────
  useEffect(() => {
    if (!flyTo || !map.current) return;
    if (flyTo.fitAll && mapContainer.current) {
      fitCountryOverview(map.current, mapContainer.current, 1200);
      return;
    }
    map.current.flyTo({ center: [flyTo.lng, flyTo.lat], zoom: flyTo.zoom, duration: 1200 });
  }, [flyTo]);

  // ── Init map once ──────────────────────────────────────────────────────────
  useEffect(() => {
    if (!mapContainer.current || map.current) return;

    const m = new maplibregl.Map({
      container: mapContainer.current,
      style: MAP_STYLE,
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      clickTolerance: 6,
    });
    fitCountryOverview(m, mapContainer.current, 0);
    map.current = m;
    (window as any)._map = m;
    m.addControl(new maplibregl.NavigationControl(), 'top-right');

    m.on('load', () => {
      // Standard route — dark dashed, behind privacy
      m.addSource('standard-route', { type: 'geojson', data: emptyLine() });
      m.addLayer({
        id: 'standard-route-casing',
        type: 'line',
        source: 'standard-route',
        paint: { 'line-color': '#555', 'line-width': 8, 'line-opacity': 0.15 },
      });
      m.addLayer({
        id: 'standard-route-line',
        type: 'line',
        source: 'standard-route',
        paint: {
          'line-color': '#444',
          'line-width': 3.5,
          'line-dasharray': [3, 4],
          'line-opacity': 0.75,
        },
      });

      // Privacy route — solid blue on top
      m.addSource('privacy-route', { type: 'geojson', data: emptyLine() });
      m.addLayer({
        id: 'privacy-route-casing',
        type: 'line',
        source: 'privacy-route',
        paint: { 'line-color': '#1a5fa8', 'line-width': 8 },
      });
      m.addLayer({
        id: 'privacy-route-line',
        type: 'line',
        source: 'privacy-route',
        paint: { 'line-color': '#3b82f6', 'line-width': 5 },
      });

      // Nationwide spatial-density clusters for continental zoom (maxzoom < DETAIL_ZOOM_THRESHOLD)
      m.addSource('cameras-overview', { type: 'geojson', data: emptyPoints() });

      // Predictive Expansion vs. Pushback Momentum Heat Map layers
      m.addSource('momentum-hotspots', { type: 'geojson', data: emptyPoints() });
      m.addLayer({
        id: 'momentum-heat-expansion',
        type: 'heatmap',
        source: 'momentum-hotspots',
        layout: { visibility: 'none' },
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'expansion_score'], 0, 0, 2, 0.45, 8, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 2, 0.75, 8, 1.4],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 2, 18, 6, 30, 10, 42],
          'heatmap-opacity': 0.65,
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(239,68,68,0)',
            0.25, 'rgba(249,115,22,0.35)',
            0.6, 'rgba(239,68,68,0.65)',
            1, 'rgba(185,28,28,0.9)',
          ],
        },
      });
      m.addLayer({
        id: 'momentum-heat-pushback',
        type: 'heatmap',
        source: 'momentum-hotspots',
        layout: { visibility: 'none' },
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'pushback_score'], 0, 0, 2, 0.45, 10, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 2, 0.85, 8, 1.5],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 2, 20, 6, 32, 10, 44],
          'heatmap-opacity': 0.7,
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(16,185,129,0)',
            0.25, 'rgba(45,212,191,0.38)',
            0.6, 'rgba(16,185,129,0.7)',
            1, 'rgba(5,150,105,0.92)',
          ],
        },
      });
      m.addLayer({
        id: 'momentum-dots',
        type: 'circle',
        source: 'momentum-hotspots',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'intensity'], 1, 4.5, 6, 7.5, 14, 11],
          'circle-color': [
            'match', ['get', 'category'],
            'pushback', '#10b981',
            'contested', '#f59e0b',
            '#ef4444',
          ],
          'circle-stroke-width': 1.4,
          'circle-stroke-color': '#0f172a',
          'circle-opacity': 0.92,
        },
      });
      m.on('click', 'momentum-dots', (e) => {
        const feat = e.features?.[0];
        if (!feat) return;
        const coords = (feat.geometry as any).coordinates.slice();
        const p: any = feat.properties || {};
        let reasons: string[] = [];
        try {
          reasons = typeof p.reasons === 'string' ? JSON.parse(p.reasons) : (p.reasons || []);
        } catch {}

        const wrap = document.createElement('div');
        wrap.style.fontFamily = 'system-ui, -apple-system, sans-serif';
        wrap.style.minWidth = '230px';
        wrap.style.maxWidth = '290px';
        wrap.style.color = '#0f172a';

        const hdr = document.createElement('div');
        hdr.style.display = 'flex';
        hdr.style.justifyContent = 'space-between';
        hdr.style.alignItems = 'center';
        hdr.style.gap = '6px';
        hdr.style.marginBottom = '4px';

        const titleEl = document.createElement('strong');
        titleEl.style.fontSize = '13px';
        titleEl.textContent = `${p.city || ''}, ${p.state || ''}`;
        hdr.appendChild(titleEl);

        const badge = document.createElement('span');
        badge.style.fontSize = '9.5px';
        badge.style.fontWeight = '800';
        badge.style.padding = '2px 6px';
        badge.style.borderRadius = '999px';
        const cat = String(p.category || 'expansion');
        if (cat === 'pushback') {
          badge.style.background = '#ecfdf5';
          badge.style.color = '#047857';
          badge.textContent = '🟢 PUSHBACK';
        } else if (cat === 'contested') {
          badge.style.background = '#fffbeb';
          badge.style.color = '#b45309';
          badge.textContent = '🟡 CONTESTED';
        } else {
          badge.style.background = '#fef2f2';
          badge.style.color = '#b91c1c';
          badge.textContent = '🔴 EXPANDING';
        }
        hdr.appendChild(badge);
        wrap.appendChild(hdr);

        const stats = document.createElement('div');
        stats.style.fontSize = '11px';
        stats.style.color = '#475569';
        stats.style.marginBottom = '6px';
        stats.textContent = `Expansion ${p.expansion_score || 0} · Pushback ${p.pushback_score || 0} · Diffs ${p.diffs_count || 0} · Radar ${p.radar_count || 0} · FOIAs ${p.foias_count || 0}`;
        wrap.appendChild(stats);

        if (reasons.length > 0) {
          const ul = document.createElement('div');
          ul.style.background = '#f8fafc';
          ul.style.border = '1px solid #e2e8f0';
          ul.style.borderRadius = '6px';
          ul.style.padding = '6px 8px';
          ul.style.marginBottom = '7px';
          ul.style.display = 'flex';
          ul.style.flexDirection = 'column';
          ul.style.gap = '4px';
          reasons.slice(0, 3).forEach((r) => {
            const li = document.createElement('div');
            li.style.fontSize = '10.5px';
            li.style.lineHeight = '1.35';
            li.textContent = `• ${r}`;
            ul.appendChild(li);
          });
          wrap.appendChild(ul);
        }

        const btnRow = document.createElement('div');
        btnRow.style.display = 'flex';
        btnRow.style.gap = '6px';
        if (p.agency_slug) {
          const portalLink = document.createElement('a');
          portalLink.href = `/portals?agency=${encodeURIComponent(p.agency_slug)}`;
          portalLink.style.flex = '1';
          portalLink.style.textAlign = 'center';
          portalLink.style.padding = '5px 7px';
          portalLink.style.borderRadius = '5px';
          portalLink.style.background = '#0f172a';
          portalLink.style.color = '#93c5fd';
          portalLink.style.fontSize = '10px';
          portalLink.style.fontWeight = '700';
          portalLink.style.textDecoration = 'none';
          portalLink.textContent = '📊 Agency Dossier →';
          portalLink.addEventListener('click', (ev) => {
            ev.preventDefault();
            window.history.pushState(null, '', portalLink.getAttribute('href')!);
            window.dispatchEvent(new PopStateEvent('popstate'));
          });
          btnRow.appendChild(portalLink);
        }
        const evLink = document.createElement('a');
        evLink.href = `/evidence?lat=${Number(coords[1]).toFixed(5)}&lon=${Number(coords[0]).toFixed(5)}`;
        evLink.style.flex = '1';
        evLink.style.textAlign = 'center';
        evLink.style.padding = '5px 7px';
        evLink.style.borderRadius = '5px';
        evLink.style.background = '#1e1b4b';
        evLink.style.color = '#c7d2fe';
        evLink.style.fontSize = '10px';
        evLink.style.fontWeight = '700';
        evLink.style.textDecoration = 'none';
        evLink.textContent = '🔎 Evidence Lookup →';
        evLink.addEventListener('click', (ev) => {
          ev.preventDefault();
          window.history.pushState(null, '', evLink.getAttribute('href')!);
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        btnRow.appendChild(evLink);
        wrap.appendChild(btnRow);

        new maplibregl.Popup({ maxWidth: '300px' }).setLngLat(coords).setDOMContent(wrap).addTo(m);
      });
      m.on('mouseenter', 'momentum-dots', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'momentum-dots', () => { m.getCanvas().style.cursor = ''; });
      m.addLayer({
        id: 'cameras-overview-glow',
        type: 'circle',
        source: 'cameras-overview',
        maxzoom: DETAIL_ZOOM_THRESHOLD,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['get', 'count'],
            1, 4.0,
            25, 8.0,
            200, 14.0,
            1000, 22.0,
          ],
          'circle-color': '#E74C3C',
          'circle-opacity': [
            'interpolate', ['linear'], ['get', 'count'],
            1, 0.08,
            50, 0.16,
            500, 0.25,
          ],
        },
      });
      m.addLayer({
        id: 'cameras-overview-dot',
        type: 'circle',
        source: 'cameras-overview',
        maxzoom: DETAIL_ZOOM_THRESHOLD,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['get', 'count'],
            1, 2.0,
            15, 3.2,
            100, 4.8,
            500, 6.8,
            1400, 8.5,
          ],
          'circle-color': '#E74C3C',
          'circle-stroke-width': 0.5,
          'circle-stroke-color': '#ffffff',
          'circle-opacity': 0.88,
        },
      });
      m.on('click', 'cameras-overview-dot', (e) => {
        const coords = (e.features?.[0]?.geometry as any)?.coordinates;
        if (coords) {
          m.flyTo({ center: coords, zoom: 10.5, duration: 900 });
        }
      });
      m.on('mouseenter', 'cameras-overview-dot', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'cameras-overview-dot', () => { m.getCanvas().style.cursor = ''; });

      // Individual camera dots — rendered at state/metro zoom (minzoom >= DETAIL_ZOOM_THRESHOLD)
      m.addSource('cameras', { type: 'geojson', data: emptyPoints() });
      m.addLayer({
        id: 'cameras-halo',
        type: 'circle',
        source: 'cameras',
        minzoom: DETAIL_ZOOM_THRESHOLD,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            7.5, 6.0,
            10, 9.0,
            13, 13.0,
          ],
          'circle-color': CATEGORY_COLOR_EXPR,
          'circle-opacity': [
            'interpolate', ['linear'], ['zoom'],
            7.5, 0.08,
            12, 0.18,
          ],
        },
      });
      m.addLayer({
        id: 'cameras-dot',
        type: 'circle',
        source: 'cameras',
        minzoom: DETAIL_ZOOM_THRESHOLD,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            7.5, 3.2,
            10, 4.5,
            13, 5.8,
            16, 7.8,
          ],
          'circle-color': CATEGORY_COLOR_EXPR,
          'circle-stroke-width': [
            'interpolate', ['linear'], ['zoom'],
            7.5, 0.9,
            11, 1.5,
            14, 2.2,
          ],
          'circle-stroke-color': '#ffffff',
          'circle-opacity': 0.94,
        },
      });

      let overviewActive = true;

      // Load nationwide 50-state overview clusters once; fall back cleanly to bbox if /overview isn't deployed yet
      fetchCameraOverview().then((clusters) => {
        const src = m.getSource('cameras-overview') as maplibregl.GeoJSONSource;
        if (src && clusters.length > 0) {
          src.setData(overviewToGeoJSON(clusters));
        } else {
          overviewActive = false;
          try {
            m.setLayerZoomRange('cameras-halo', 0, 24);
            m.setLayerZoomRange('cameras-dot', 0, 24);
          } catch {}
          loadViewportCameras();
        }
      });

      // Dynamic individual camera loading by bounding box (only when zoomed past DETAIL_ZOOM_THRESHOLD unless overview unavailable)
      const fetchCamerasBbox = (bbox: { min_lon: number; min_lat: number; max_lon: number; max_lat: number }) =>
        fetch(`${API_BASE}/cameras/bbox`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bbox),
        })
          .then(r => r.json())
          .then((cams: Camera[]) => {
            const src = m.getSource('cameras') as maplibregl.GeoJSONSource;
            if (src) src.setData(camerasToGeoJSON(cams));
          })
          .catch(() => {});

      // Helper to fetch current viewport cameras with a 20% spatial padding buffer
      const loadViewportCameras = () => {
        if (overviewActive && m.getZoom() < DETAIL_ZOOM_THRESHOLD - 0.3) return;
        const b = m.getBounds();
        const spanLon = b.getEast() - b.getWest();
        const spanLat = b.getNorth() - b.getSouth();
        fetchCamerasBbox({
          min_lon: Math.max(b.getWest() - spanLon * 0.2, -180),
          min_lat: Math.max(b.getSouth() - spanLat * 0.2, -90),
          max_lon: Math.min(b.getEast() + spanLon * 0.2, 180),
          max_lat: Math.min(b.getNorth() + spanLat * 0.2, 90),
        });
      };

      // Foreground Copilot user location dot
      m.addSource('user-location', { type: 'geojson', data: emptyPoints() });
      m.addLayer({
        id: 'user-location-halo',
        type: 'circle',
        source: 'user-location',
        paint: { 'circle-radius': 16, 'circle-color': '#3b82f6', 'circle-opacity': 0.22 },
      });
      m.addLayer({
        id: 'user-location-dot',
        type: 'circle',
        source: 'user-location',
        paint: {
          'circle-radius': 7,
          'circle-color': '#2563eb',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#ffffff',
        },
      });

      // Load detail cameras immediately if initial zoom starts zoomed in
      loadViewportCameras();

      // Reload by viewport on moveend (debounced) for fast dynamic browsing across all 50 states
      let moveTimer: ReturnType<typeof setTimeout>;
      m.on('moveend', () => {
        clearTimeout(moveTimer);
        moveTimer = setTimeout(loadViewportCameras, 350);
      });

      // Track active map browsing (once per session on user pan or zoom)
      const trackBrowse = () => {
        if (!hasTrackedBrowse.current) {
          hasTrackedBrowse.current = true;
          try {
            track('map_browsed');
          } catch {}
        }
      };

      m.on('dragend', trackBrowse);
      m.on('zoomend', (e: any) => {
        if (e.originalEvent) {
          trackBrowse();
        }
      });

      // Click → popup
      // Displays agency transparency data (retention, searches, sharing network)
      // from Eyes on Flock under CC BY-SA 4.0.
      m.on('click', 'cameras-dot', async (e) => {
        try {
          track('camera_inspected');
        } catch {}
        const props = e.features?.[0]?.properties ?? {};
        const coords = (e.features?.[0]?.geometry as any).coordinates;
        const camId = props.id ? Number(props.id) : null;

        const container = document.createElement('div');
        container.style.fontFamily = 'system-ui, -apple-system, sans-serif';
        container.style.fontSize = '12px';
        container.style.color = '#0f172a';
        container.style.minWidth = '230px';
        container.style.maxWidth = '290px';
        container.style.padding = '2px';

        const title = document.createElement('div');
        title.style.fontWeight = '700';
        title.style.fontSize = '13px';
        title.style.color = '#0f172a';
        title.style.marginBottom = '2px';
        title.textContent = String(props.operator || 'ALPR Camera');
        container.appendChild(title);

        const sub = document.createElement('div');
        sub.style.fontSize = '11px';
        sub.style.color = '#64748b';
        sub.style.marginBottom = '6px';
        sub.textContent = 'Loading transparency record...';
        container.appendChild(sub);

        new maplibregl.Popup({ maxWidth: '320px', closeButton: true })
          .setLngLat(coords)
          .setDOMContent(container)
          .addTo(m);

        if (camId) {
          const agency = await fetchCameraAgency(camId);
          if (agency) {
            if (agency.camera_category && agency.camera_category !== 'alpr') {
              const isRedLight = agency.camera_category === 'red_light';
              try {
                track('enforcement_camera_inspected', { category: agency.camera_category });
              } catch {}
              container.innerHTML = '';

              const headerRow = document.createElement('div');
              headerRow.style.display = 'flex';
              headerRow.style.alignItems = 'flex-start';
              headerRow.style.justifyContent = 'space-between';
              headerRow.style.gap = '6px';
              headerRow.style.marginBottom = '4px';

              const nameEl = document.createElement('div');
              nameEl.style.fontWeight = '700';
              nameEl.style.fontSize = '13px';
              nameEl.style.color = '#0f172a';
              nameEl.style.lineHeight = '1.25';
              nameEl.textContent = agency.operator || props.operator || (isRedLight ? 'Red-Light / RTOR Camera' : 'Speed Safety Camera');
              headerRow.appendChild(nameEl);

              const badge = document.createElement('span');
              badge.style.background = isRedLight ? '#faf5ff' : '#fffbeb';
              badge.style.color = isRedLight ? '#7e22ce' : '#b45309';
              badge.style.fontSize = '9px';
              badge.style.fontWeight = '700';
              badge.style.padding = '2px 6px';
              badge.style.borderRadius = '10px';
              badge.style.border = `1px solid ${isRedLight ? '#d8b4fe' : '#fde68a'}`;
              badge.style.whiteSpace = 'nowrap';
              badge.textContent = isRedLight ? '🚦 RED-LIGHT / RTOR' : '⚡ SPEED CAM';
              headerRow.appendChild(badge);
              container.appendChild(headerRow);

              const subRow = document.createElement('div');
              subRow.style.fontSize = '11px';
              subRow.style.color = '#64748b';
              subRow.style.marginBottom = '8px';
              subRow.textContent = [agency.status_label, agency.jurisdiction_name].filter(Boolean).join(' · ') || 'Automated traffic enforcement';
              container.appendChild(subRow);

              const grid = document.createElement('div');
              grid.style.background = '#f8fafc';
              grid.style.border = '1px solid #e2e8f0';
              grid.style.borderRadius = '6px';
              grid.style.padding = '6px 8px';
              grid.style.marginBottom = '8px';
              grid.style.display = 'flex';
              grid.style.flexDirection = 'column';
              grid.style.gap = '5px';
              grid.style.fontSize = '11px';

              const addRow = (lbl: string, val: string) => {
                const row = document.createElement('div');
                const l = document.createElement('span');
                l.style.color = '#64748b';
                l.style.fontSize = '10px';
                l.style.display = 'block';
                l.textContent = lbl;
                const v = document.createElement('strong');
                v.style.color = '#0f172a';
                v.textContent = val;
                row.appendChild(l);
                row.appendChild(v);
                grid.appendChild(row);
              };

              if (agency.enforcement_rule) addRow('Trigger / Rule:', agency.enforcement_rule);
              if (agency.fine_range) addRow('Penalty / Points:', agency.fine_range);
              if (agency.retention_summary) addRow('Privacy / Purge Rule:', agency.retention_summary);
              if (agency.notes) addRow('Corridor Details:', agency.notes);
              container.appendChild(grid);

              if (agency.enforcement_program) {
                const ep = agency.enforcement_program;
                const progBox = document.createElement('div');
                progBox.style.background = '#eff6ff';
                progBox.style.border = '1px solid #bfdbfe';
                progBox.style.borderRadius = '6px';
                progBox.style.padding = '5px 8px';
                progBox.style.marginBottom = '6px';
                progBox.style.fontSize = '10.5px';
                progBox.style.color = '#1e3a8a';
                progBox.textContent = `📄 ${ep.agency_name} · Vendor: ${ep.vendor}${ep.statute ? ` (${ep.statute})` : ''}`;
                container.appendChild(progBox);
              }

              const packetBtn = document.createElement('button');
              packetBtn.type = 'button';
              packetBtn.style.display = 'block';
              packetBtn.style.width = '100%';
              packetBtn.style.textAlign = 'center';
              packetBtn.style.background = '#7c2d12';
              packetBtn.style.color = '#fed7aa';
              packetBtn.style.fontWeight = '700';
              packetBtn.style.fontSize = '10.5px';
              packetBtn.style.padding = '6px 8px';
              packetBtn.style.borderRadius = '5px';
              packetBtn.style.border = '1px solid #ea580c';
              packetBtn.style.cursor = 'pointer';
              packetBtn.style.marginBottom = '6px';
              packetBtn.textContent = '⚖️ Download 1-Tap Ticket Contest Packet ↓';
              packetBtn.addEventListener('click', () => {
                const pkt = buildTicketContestPacket({
                  city: agency.place_name || agency.enforcement_program?.city,
                  state: agency.state || agency.enforcement_program?.state,
                  agencyName: agency.enforcement_program?.agency_name || agency.operator,
                  operator: agency.operator || props.operator,
                  vendor: agency.enforcement_program?.vendor,
                  statute: agency.enforcement_program?.statute,
                  cameraCategory: agency.camera_category,
                  enforcementRule: agency.enforcement_rule || agency.enforcement_program?.trigger_threshold,
                  fineRange: agency.fine_range || agency.enforcement_program?.fine_structure,
                  notes: agency.notes,
                  calibrationUrl: agency.enforcement_program?.calibration_url,
                  rtorEnforcement: Boolean(agency.enforcement_program?.rtor_enforcement),
                  lat: coords[1],
                  lon: coords[0],
                });
                const slug = (agency.place_name || agency.state || 'enforcement').toLowerCase().replace(/[^a-z0-9]+/g, '-');
                downloadTextFile(`fourthroute-contest-packet-${slug}-${props.id}.txt`, pkt);
                packetBtn.textContent = '✓ Contest & Discovery Packet Downloaded';
                try { track('ticket_contest_packet_downloaded', { category: agency.camera_category }); } catch {}
              });
              container.appendChild(packetBtn);

              const hubBtn = document.createElement('a');
              hubBtn.href = `/portals?tab=enforcement${agency.state ? `&state=${encodeURIComponent(agency.state)}` : ''}`;
              hubBtn.style.display = 'block';
              hubBtn.style.textAlign = 'center';
              hubBtn.style.background = '#0f172a';
              hubBtn.style.color = '#fcd34d';
              hubBtn.style.fontWeight = '700';
              hubBtn.style.fontSize = '10.5px';
              hubBtn.style.padding = '6px 8px';
              hubBtn.style.borderRadius = '5px';
              hubBtn.style.border = '1px solid #334155';
              hubBtn.style.textDecoration = 'none';
              hubBtn.style.marginBottom = '6px';
              hubBtn.textContent = '⚖️ Audit Vendor, Fines & Calibration FOIA →';
              hubBtn.addEventListener('click', (ev) => {
                ev.preventDefault();
                window.history.pushState(null, '', hubBtn.getAttribute('href')!);
                window.dispatchEvent(new PopStateEvent('popstate'));
              });
              container.appendChild(hubBtn);

              if (agency.program_url || agency.enforcement_program?.calibration_url) {
                const ext = document.createElement('a');
                ext.href = agency.enforcement_program?.calibration_url || agency.program_url || '#';
                ext.target = '_blank';
                ext.rel = 'noopener noreferrer';
                ext.style.display = 'block';
                ext.style.textAlign = 'center';
                ext.style.background = '#2563eb';
                ext.style.color = '#ffffff';
                ext.style.fontWeight = '600';
                ext.style.fontSize = '10.5px';
                ext.style.padding = '5px 8px';
                ext.style.borderRadius = '5px';
                ext.style.textDecoration = 'none';
                ext.style.marginBottom = '4px';
                ext.textContent = agency.enforcement_program?.calibration_url ? 'Official City Calibration Logs ↗' : 'Official City Program Page ↗';
                container.appendChild(ext);
              }
              const evBtn = document.createElement('a');
              evBtn.href = `/evidence?lat=${coords[1].toFixed(5)}&lon=${coords[0].toFixed(5)}`;
              evBtn.style.display = 'block';
              evBtn.style.textAlign = 'center';
              evBtn.style.background = '#1e293b';
              evBtn.style.color = '#c7d2fe';
              evBtn.style.fontWeight = '600';
              evBtn.style.fontSize = '10px';
              evBtn.style.padding = '5px 8px';
              evBtn.style.borderRadius = '5px';
              evBtn.style.textDecoration = 'none';
              evBtn.textContent = '🔎 Open Defense / Discovery Lookup Here →';
              evBtn.addEventListener('click', (ev) => {
                ev.preventDefault();
                window.history.pushState(null, '', evBtn.getAttribute('href')!);
                window.dispatchEvent(new PopStateEvent('popstate'));
              });
              container.appendChild(evBtn);
              appendGroundCheckWidget(container, props.id, agency);
              return;
            }

            try {
              track('camera_dossier_viewed', {
                has_verified_portal: agency.has_verified_portal,
                agency_type: agency.agency_type || 'unknown'
              });
            } catch {}
            container.innerHTML = '';

            // Top Header
            const headerRow = document.createElement('div');
            headerRow.style.display = 'flex';
            headerRow.style.alignItems = 'flex-start';
            headerRow.style.justifyContent = 'space-between';
            headerRow.style.gap = '6px';
            headerRow.style.marginBottom = '4px';

            const nameEl = document.createElement('div');
            nameEl.style.fontWeight = '700';
            nameEl.style.fontSize = '13px';
            nameEl.style.color = '#0f172a';
            nameEl.style.lineHeight = '1.25';
            nameEl.textContent = agency.display_agency_name || props.operator || 'Law Enforcement Agency';
            headerRow.appendChild(nameEl);

            const makeBadge = (label: string, bg: string, fg: string, border: string) => {
              const badge = document.createElement('span');
              badge.style.background = bg;
              badge.style.color = fg;
              badge.style.fontSize = '9px';
              badge.style.fontWeight = '700';
              badge.style.padding = '2px 5px';
              badge.style.borderRadius = '10px';
              badge.style.border = `1px solid ${border}`;
              badge.style.whiteSpace = 'nowrap';
              badge.textContent = label;
              return badge;
            };

            if (agency.has_verified_portal) {
              headerRow.appendChild(makeBadge('Portal Verified', '#ecfdf5', '#059669', '#a7f3d0'));
            } else {
              const ownerStyles: Record<string, [string, string, string, string]> = {
                private: ['Private / Retail / HOA', '#fffbeb', '#b45309', '#fde68a'],
                state: ['State / Federal', '#eff6ff', '#1d4ed8', '#bfdbfe'],
                federal: ['State / Federal', '#eff6ff', '#1d4ed8', '#bfdbfe'],
                police: ['Municipal / Sheriff', '#f1f5f9', '#475569', '#cbd5e1'],
                local_government: ['Municipal / Sheriff', '#f1f5f9', '#475569', '#cbd5e1'],
              };
              const [lbl, bg, fg, brd] =
                ownerStyles[agency.owner_type || ''] || ['Unverified Owner', '#f1f5f9', '#64748b', '#cbd5e1'];
              headerRow.appendChild(makeBadge(lbl, bg, fg, brd));
            }
            container.appendChild(headerRow);

            // Subtitle
            const subRow = document.createElement('div');
            subRow.style.fontSize = '11px';
            subRow.style.color = '#64748b';
            subRow.style.marginBottom = '8px';
            const locText = agency.jurisdiction_name ? `Area: ${agency.jurisdiction_name}` : '';
            const camText = agency.portal_cameras ? ` · ${agency.portal_cameras} cameras in fleet` : '';
            subRow.textContent = `${locText}${camText}`.trim() || 'Active surveillance node';
            container.appendChild(subRow);

            // Stats Grid
            const grid = document.createElement('div');
            grid.style.background = '#f8fafc';
            grid.style.border = '1px solid #e2e8f0';
            grid.style.borderRadius = '6px';
            grid.style.padding = '6px 8px';
            grid.style.marginBottom = '8px';
            grid.style.display = 'grid';
            grid.style.gridTemplateColumns = '1fr 1fr';
            grid.style.gap = '6px';
            grid.style.fontSize = '11px';

            const appendStatCell = (label: string, value: string, spanTwo = false) => {
              const cell = document.createElement('div');
              if (spanTwo) cell.style.gridColumn = 'span 2';
              const lblEl = document.createElement('span');
              lblEl.style.color = '#64748b';
              lblEl.style.fontSize = '10px';
              lblEl.style.display = 'block';
              lblEl.textContent = label;
              const valEl = document.createElement('strong');
              valEl.textContent = value;
              cell.appendChild(lblEl);
              cell.appendChild(valEl);
              grid.appendChild(cell);
            };

            appendStatCell(
              'Retention:',
              agency.portal_retention_days ? `${agency.portal_retention_days} days` : 'Not disclosed'
            );
            appendStatCell(
              '30d Searches:',
              agency.portal_searches_30d !== null && agency.portal_searches_30d !== undefined
                ? agency.portal_searches_30d.toLocaleString()
                : 'Not disclosed'
            );

            const hasReceivingCount =
              agency.portal_receiving_partners_count !== null &&
              agency.portal_receiving_partners_count !== undefined;
            appendStatCell(
              hasReceivingCount ? 'Outgoing Shares:' : 'Data Sharing Reach:',
              agency.portal_sharing_partners_count !== null &&
                agency.portal_sharing_partners_count !== undefined
                ? hasReceivingCount
                  ? `${agency.portal_sharing_partners_count} agencies`
                  : `Shared with ${agency.portal_sharing_partners_count} partner agencies`
                : 'Local only / Not disclosed',
              !hasReceivingCount
            );

            if (hasReceivingCount) {
              appendStatCell(
                'Incoming Feeds:',
                `${agency.portal_receiving_partners_count} agencies`
              );
            }

            if (
              agency.has_verified_portal ||
              (agency.portal_public_search_audit !== null &&
                agency.portal_public_search_audit !== undefined)
            ) {
              appendStatCell(
                'Public Search Audit:',
                agency.portal_public_search_audit ? 'Published ✓' : 'Not Publicly Published',
                true
              );
            }

            container.appendChild(grid);

            const partners = Array.isArray(agency.portal_sharing_partners)
              ? agency.portal_sharing_partners.filter(Boolean)
              : [];
            const prohibitedUses = (agency.portal_prohibited_uses || '').trim();
            if (partners.length > 0 || prohibitedUses) {
              const toggleBtn = document.createElement('button');
              toggleBtn.type = 'button';
              const baseLabel =
                partners.length > 0 && prohibitedUses
                  ? `View ${partners.length} Shared Partners & Policy`
                  : partners.length > 0
                    ? `View ${partners.length} Shared Partner Agencies`
                    : 'View Prohibited Uses Policy';
              toggleBtn.textContent = `${baseLabel} ▾`;
              toggleBtn.style.width = '100%';
              toggleBtn.style.background = '#f1f5f9';
              toggleBtn.style.border = '1px solid #cbd5e1';
              toggleBtn.style.borderRadius = '5px';
              toggleBtn.style.padding = '5px 8px';
              toggleBtn.style.fontSize = '10.5px';
              toggleBtn.style.fontWeight = '600';
              toggleBtn.style.color = '#1e293b';
              toggleBtn.style.cursor = 'pointer';
              toggleBtn.style.marginBottom = '6px';
              toggleBtn.style.textAlign = 'left';

              const detailsPanel = document.createElement('div');
              detailsPanel.style.display = 'none';
              detailsPanel.style.background = '#f8fafc';
              detailsPanel.style.border = '1px solid #e2e8f0';
              detailsPanel.style.borderRadius = '5px';
              detailsPanel.style.padding = '6px 8px';
              detailsPanel.style.marginBottom = '6px';
              detailsPanel.style.maxHeight = '140px';
              detailsPanel.style.overflowY = 'auto';
              detailsPanel.style.fontSize = '10.5px';
              detailsPanel.style.color = '#334155';

              if (prohibitedUses) {
                const policyTitle = document.createElement('div');
                policyTitle.style.fontWeight = '700';
                policyTitle.style.color = '#0f172a';
                policyTitle.style.marginBottom = '2px';
                policyTitle.textContent = 'Prohibited Uses:';
                const policyText = document.createElement('div');
                policyText.style.marginBottom = partners.length > 0 ? '6px' : '0';
                policyText.textContent = prohibitedUses;
                detailsPanel.appendChild(policyTitle);
                detailsPanel.appendChild(policyText);
              }

              if (partners.length > 0) {
                const partnersTitle = document.createElement('div');
                partnersTitle.style.fontWeight = '700';
                partnersTitle.style.color = '#0f172a';
                partnersTitle.style.marginBottom = '2px';
                partnersTitle.textContent = `Shared Partner Agencies (${partners.length}):`;
                detailsPanel.appendChild(partnersTitle);

                const shown = partners.slice(0, 15);
                const listEl = document.createElement('div');
                listEl.style.lineHeight = '1.35';
                listEl.textContent = shown.join(' · ');
                detailsPanel.appendChild(listEl);

                if (partners.length > 15) {
                  const moreEl = document.createElement('div');
                  moreEl.style.marginTop = '3px';
                  moreEl.style.fontStyle = 'italic';
                  moreEl.style.color = '#64748b';
                  moreEl.textContent = `…and ${partners.length - 15} more partner agencies`;
                  detailsPanel.appendChild(moreEl);
                }
              }

              toggleBtn.addEventListener('click', () => {
                const isOpen = detailsPanel.style.display === 'block';
                detailsPanel.style.display = isOpen ? 'none' : 'block';
                toggleBtn.textContent = `${baseLabel} ${isOpen ? '▾' : '▴'}`;
              });

              container.appendChild(toggleBtn);
              container.appendChild(detailsPanel);
            }

            // Verified enforcement actions / statewide statutory caps
            const civicActions = Array.isArray(agency.actions) ? agency.actions.slice(0, 2) : [];
            if (civicActions.length > 0) {
              civicActions.forEach(act => {
                const box = document.createElement('div');
                const isStatute = act.action_type === 'statute_cap';
                box.style.background = isStatute ? '#eff6ff' : '#fef2f2';
                box.style.border = `1px solid ${isStatute ? '#bfdbfe' : '#fecaca'}`;
                box.style.borderRadius = '6px';
                box.style.padding = '6px 8px';
                box.style.marginBottom = '6px';
                box.style.fontSize = '10.5px';
                box.style.lineHeight = '1.35';
                box.style.color = isStatute ? '#1e3a8a' : '#7f1d1d';

                const tagEl = document.createElement('div');
                tagEl.style.fontWeight = '700';
                tagEl.style.fontSize = '10px';
                tagEl.style.marginBottom = '2px';
                tagEl.textContent = isStatute
                  ? `⚖️ ${act.statute_or_vote || 'State ALPR Law'}${act.retention_cap_days ? ` · ${act.retention_cap_days}d Max Cap` : ''}`
                  : `🚨 ${act.statute_or_vote || 'Civic Action'} (${act.action_date})`;

                const headEl = document.createElement('div');
                headEl.textContent = act.headline;

                box.appendChild(tagEl);
                box.appendChild(headEl);
                container.appendChild(box);
              });
            }

            // Verified municipal contract status & spend
            if (agency.contract) {
              const c = agency.contract;
              const cBox = document.createElement('div');
              const isStopped = c.status === 'terminated' || c.status === 'switched' || c.status === 'expired';
              cBox.style.background = isStopped ? '#fffbeb' : '#f1f5f9';
              cBox.style.border = `1px solid ${isStopped ? '#fde68a' : '#cbd5e1'}`;
              cBox.style.borderRadius = '6px';
              cBox.style.padding = '5px 8px';
              cBox.style.marginBottom = '6px';
              cBox.style.fontSize = '10.5px';
              cBox.style.color = '#334155';

              const costStr = c.contract_value_usd
                ? ` · $${c.contract_value_usd.toLocaleString()}`
                : c.annual_cost_usd
                  ? ` · ~$${c.annual_cost_usd.toLocaleString()}/yr`
                  : '';
              cBox.textContent = `📄 Contract (${c.status.toUpperCase()}): ${c.vendor}${costStr}`;
              container.appendChild(cBox);
            }

            // Documented misuse / internal audit violations
            const incList = Array.isArray(agency.incidents) ? agency.incidents.slice(0, 2) : [];
            incList.forEach(inc => {
              const iBox = document.createElement('div');
              iBox.style.background = '#fef2f2';
              iBox.style.border = '1px solid #fca5a5';
              iBox.style.borderRadius = '6px';
              iBox.style.padding = '5px 8px';
              iBox.style.marginBottom = '6px';
              iBox.style.fontSize = '10.5px';
              iBox.style.color = '#7f1d1d';
              const tag = document.createElement('div');
              tag.style.fontWeight = '700';
              tag.style.fontSize = '10px';
              tag.textContent = `⚠️ Documented Misuse (${inc.incident_date})`;
              const txt = document.createElement('div');
              txt.textContent = inc.headline;
              iBox.appendChild(tag);
              iBox.appendChild(txt);
              container.appendChild(iBox);
            });

            // Federal grants / contracts (USASpending.gov)
            const fedList = Array.isArray(agency.federal_awards) ? agency.federal_awards.slice(0, 2) : [];
            fedList.forEach(aw => {
              const fBox = document.createElement('div');
              fBox.style.background = '#ecfdf5';
              fBox.style.border = '1px solid #a7f3d0';
              fBox.style.borderRadius = '6px';
              fBox.style.padding = '5px 8px';
              fBox.style.marginBottom = '6px';
              fBox.style.fontSize = '10.5px';
              fBox.style.color = '#065f46';
              fBox.textContent = `🏛️ Federal ${aw.award_type}: $${Math.round(aw.amount_usd).toLocaleString()} (${aw.awarding_agency})`;
              container.appendChild(fBox);
            });

            // Filed MuckRock FOIA disclosures
            const foiaList = Array.isArray(agency.foia_requests) ? agency.foia_requests.slice(0, 2) : [];
            foiaList.forEach(fr => {
              const foiaLink = document.createElement('a');
              foiaLink.href = fr.foia_url;
              foiaLink.target = '_blank';
              foiaLink.rel = 'noopener noreferrer';
              foiaLink.style.display = 'block';
              foiaLink.style.background = '#f8fafc';
              foiaLink.style.border = '1px solid #cbd5e1';
              foiaLink.style.borderRadius = '6px';
              foiaLink.style.padding = '5px 8px';
              foiaLink.style.marginBottom = '6px';
              foiaLink.style.fontSize = '10.5px';
              foiaLink.style.color = '#1e293b';
              foiaLink.style.textDecoration = 'none';
              foiaLink.textContent = `📂 FOIA (${fr.status === 'done' ? 'Released' : fr.status}): ${fr.title} ↗`;
              container.appendChild(foiaLink);
            });

            // Pending / federal court dockets (CourtListener)
            const courtList = Array.isArray(agency.court_cases) ? agency.court_cases.slice(0, 1) : [];
            courtList.forEach(cc => {
              const cLink = document.createElement('a');
              cLink.href = cc.case_url;
              cLink.target = '_blank';
              cLink.rel = 'noopener noreferrer';
              cLink.style.display = 'block';
              cLink.style.background = '#fef2f2';
              cLink.style.border = '1px solid #fecaca';
              cLink.style.borderRadius = '6px';
              cLink.style.padding = '5px 8px';
              cLink.style.marginBottom = '6px';
              cLink.style.fontSize = '10.5px';
              cLink.style.color = '#7f1d1d';
              cLink.style.textDecoration = 'none';
              cLink.textContent = `⚖️ Lawsuit: ${cc.case_name} ↗`;
              container.appendChild(cLink);
            });

            // Highlight non-local intelligence clearinghouses, federal partners & insurance bureaus
            const eco = classifySharingPartners(partners);
            const ecoParts: string[] = [];
            if (eco.fusionCenters.length > 0) ecoParts.push(`🛰️ ${eco.fusionCenters.length} Fusion/Intel`);
            if (eco.federalPartners.length > 0) ecoParts.push(`🏛️ ${eco.federalPartners.length} Federal`);
            if (eco.insuranceAndState.length > 0) ecoParts.push(`🛡️ ${eco.insuranceAndState.length} Insurance/State`);
            if (ecoParts.length > 0) {
              const ecoBox = document.createElement('div');
              ecoBox.style.background = '#eef2ff';
              ecoBox.style.border = '1px solid #c7d2fe';
              ecoBox.style.borderRadius = '6px';
              ecoBox.style.padding = '5px 8px';
              ecoBox.style.marginBottom = '6px';
              ecoBox.style.fontSize = '10.5px';
              ecoBox.style.fontWeight = '600';
              ecoBox.style.color = '#312e81';
              ecoBox.textContent = `Non-Local Clearinghouses: ${ecoParts.join(' · ')}`;
              container.appendChild(ecoBox);
            }

            // Commercial / private vendor ecosystem context
            const vendorNote = getVendorEcosystemNote(agency.operator || props.operator, agency.owner_type);
            if (vendorNote) {
              const vBox = document.createElement('div');
              vBox.style.background = vendorNote.tone === 'warn' ? '#fffbeb' : '#f8fafc';
              vBox.style.border = `1px solid ${vendorNote.tone === 'warn' ? '#fde68a' : '#e2e8f0'}`;
              vBox.style.borderRadius = '6px';
              vBox.style.padding = '5px 8px';
              vBox.style.marginBottom = '6px';
              vBox.style.fontSize = '10px';
              vBox.style.lineHeight = '1.35';
              vBox.style.color = '#334155';
              const vTitle = document.createElement('div');
              vTitle.style.fontWeight = '700';
              vTitle.textContent = vendorNote.label;
              const vBody = document.createElement('div');
              vBody.textContent = vendorNote.detail;
              vBox.appendChild(vTitle);
              vBox.appendChild(vBody);
              container.appendChild(vBox);
            }

            // Portal link if available
            if (agency.portal_url) {
              const link = document.createElement('a');
              link.href = agency.portal_url;
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
              link.style.display = 'block';
              link.style.textAlign = 'center';
              link.style.background = '#2563eb';
              link.style.color = '#ffffff';
              link.style.fontWeight = '600';
              link.style.fontSize = '11px';
              link.style.padding = '5px 8px';
              link.style.borderRadius = '5px';
              link.style.textDecoration = 'none';
              link.style.marginBottom = '6px';
              link.textContent = 'View Official Transparency Portal ↗';
              link.addEventListener('click', () => {
                try {
                  track('transparency_portal_opened');
                } catch {}
              });
              container.appendChild(link);
            }

            if (agency.agency_slug) {
              const hubLink = document.createElement('a');
              hubLink.href = `/portals?agency=${encodeURIComponent(agency.agency_slug)}`;
              hubLink.target = '_blank';
              hubLink.rel = 'noopener noreferrer';
              hubLink.style.display = 'block';
              hubLink.style.textAlign = 'center';
              hubLink.style.background = '#0f172a';
              hubLink.style.color = '#93c5fd';
              hubLink.style.fontWeight = '600';
              hubLink.style.fontSize = '10.5px';
              hubLink.style.padding = '5px 8px';
              hubLink.style.borderRadius = '5px';
              hubLink.style.border = '1px solid #334155';
              hubLink.style.textDecoration = 'none';
              hubLink.style.marginBottom = '6px';
              hubLink.textContent = '📊 Open Full Agency Dossier in Hub ↗';
              container.appendChild(hubLink);
            }

            const evAlprBtn = document.createElement('a');
            evAlprBtn.href = `/evidence?lat=${coords[1].toFixed(5)}&lon=${coords[0].toFixed(5)}`;
            evAlprBtn.style.display = 'block';
            evAlprBtn.style.textAlign = 'center';
            evAlprBtn.style.background = '#1e1b4b';
            evAlprBtn.style.color = '#c7d2fe';
            evAlprBtn.style.fontWeight = '600';
            evAlprBtn.style.fontSize = '10px';
            evAlprBtn.style.padding = '5px 8px';
            evAlprBtn.style.borderRadius = '5px';
            evAlprBtn.style.border = '1px solid #4338ca';
            evAlprBtn.style.textDecoration = 'none';
            evAlprBtn.style.marginBottom = '6px';
            evAlprBtn.textContent = '🔎 Defense / Discovery Lookup Here →';
            evAlprBtn.addEventListener('click', (ev) => {
              ev.preventDefault();
              window.history.pushState(null, '', evAlprBtn.getAttribute('href')!);
              window.dispatchEvent(new PopStateEvent('popstate'));
            });
            container.appendChild(evAlprBtn);

            // Contextual Commuter Lockdown / Broker Purge action link
            const lockdownLink = document.createElement('a');
            lockdownLink.href = '/lockdown';
            lockdownLink.style.display = 'block';
            lockdownLink.style.textAlign = 'center';
            lockdownLink.style.background = '#0f172a';
            lockdownLink.style.color = '#4ade80';
            lockdownLink.style.fontWeight = '600';
            lockdownLink.style.fontSize = '10.5px';
            lockdownLink.style.padding = '5px 8px';
            lockdownLink.style.borderRadius = '5px';
            lockdownLink.style.textDecoration = 'none';
            lockdownLink.style.marginBottom = '6px';
            lockdownLink.style.border = '1px solid #1e293b';
            lockdownLink.textContent = '🛡️ Purge Plate-Linked Broker Data & RF Shield →';
            lockdownLink.addEventListener('click', (ev) => {
              ev.preventDefault();
              try {
                track('camera_popup_lockdown_click');
              } catch {}
              window.history.pushState(null, '', '/lockdown');
              window.dispatchEvent(new PopStateEvent('popstate'));
            });
            container.appendChild(lockdownLink);

            appendGroundCheckWidget(container, props.id, agency);

            // Attribution footer
            const attr = document.createElement('div');
            attr.style.fontSize = '9px';
            attr.style.color = '#94a3b8';
            attr.style.textAlign = 'center';
            attr.textContent = 'Data: Eyes on Flock (CC BY-SA 4.0)';
            container.appendChild(attr);
          } else {
            sub.textContent = 'OSM community verified camera';
            appendGroundCheckWidget(container, props.id, null);
          }
        }
      });
      m.on('mouseenter', 'cameras-dot', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'cameras-dot', () => { m.getCanvas().style.cursor = ''; });

      if (onMapLongPress) {
        m.on('contextmenu', (e) => { onMapLongPress(e.lngLat.lat, e.lngLat.lng); });
      }
    });

    return () => { map.current?.remove(); map.current = null; };
  }, []);

  // ── Update route lines ─────────────────────────────────────────────────────
  useEffect(() => {
    const m = map.current;
    if (!m) return;

    const update = () => {
      const ps = m.getSource('privacy-route') as maplibregl.GeoJSONSource;
      const ss = m.getSource('standard-route') as maplibregl.GeoJSONSource;
      if (ps) ps.setData(privacyLine.length > 0
        ? { type: 'Feature', geometry: { type: 'LineString', coordinates: privacyLine }, properties: {} }
        : emptyLine());
      if (ss) ss.setData(standardLine.length > 0
        ? { type: 'Feature', geometry: { type: 'LineString', coordinates: standardLine }, properties: {} }
        : emptyLine());
      if (privacyLine.length > 0) {
        const lons = privacyLine.map(c => c[0]);
        const lats = privacyLine.map(c => c[1]);
        m.fitBounds(
          [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]],
          { padding: 60, duration: 800 }
        );
      }
    };

    if (m.isStyleLoaded()) update();
    else m.once('load', update);
  }, [privacyLine, standardLine]);

  // ── Update camera overlay when route-specific cameras arrive ───────────────
  useEffect(() => {
    if (cameras.length === 0) return;
    const m = map.current;
    if (!m) return;

    const update = () => {
      const src = m.getSource('cameras') as maplibregl.GeoJSONSource;
      if (src) src.setData(camerasToGeoJSON(cameras));
    };

    if (m.isStyleLoaded()) update();
    else m.once('load', update);
  }, [cameras]);

  // ── Update live user GPS dot when foreground Copilot is active ──────────────
  useEffect(() => {
    const m = map.current;
    if (!m) return;

    const update = () => {
      const src = m.getSource('user-location') as maplibregl.GeoJSONSource;
      if (!src) return;
      if (userLocation) {
        src.setData({
          type: 'FeatureCollection',
          features: [{
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [userLocation.lon, userLocation.lat] },
            properties: {},
          }],
        });
      } else {
        src.setData(emptyPoints());
      }
    };

    if (m.isStyleLoaded()) update();
    else m.once('load', update);
  }, [userLocation]);

  // ── Filter displayed camera layers dynamically ───────────────────────────
  useEffect(() => {
    const m = map.current;
    if (!m || !m.isStyleLoaded()) return;
    const active = (['alpr', 'speed', 'red_light'] as CameraCategory[]).filter(c => visibleCategories[c]);
    const filterExpr: any = active.length === 0
      ? ['==', ['get', 'camera_category'], '__none__']
      : ['in', ['coalesce', ['get', 'camera_category'], 'alpr'], ['literal', active]];
    try {
      m.setFilter('cameras-dot', filterExpr);
      m.setFilter('cameras-halo', filterExpr);
    } catch {}
  }, [visibleCategories]);

  // ── Toggle Predictive Expansion vs. Pushback Momentum Heat Map ─────────────
  useEffect(() => {
    const m = map.current;
    if (!m) return;

    const applyToggle = () => {
      const heatVis = showMomentumHeat ? 'visible' : 'none';
      const camVis = showMomentumHeat ? 'none' : 'visible';
      ['momentum-heat-expansion', 'momentum-heat-pushback', 'momentum-dots'].forEach(id => {
        try { m.setLayoutProperty(id, 'visibility', heatVis); } catch {}
      });
      ['cameras-overview-glow', 'cameras-overview-dot'].forEach(id => {
        try { m.setLayoutProperty(id, 'visibility', camVis); } catch {}
      });
      if (showMomentumHeat && !momentumLoadedRef.current) {
        momentumLoadedRef.current = true;
        fetchMomentumHeatmap()
          .then((resp) => {
            const src = m.getSource('momentum-hotspots') as maplibregl.GeoJSONSource | undefined;
            if (src) src.setData(momentumToGeoJSON(resp.hotspots || []));
          })
          .catch(() => {
            momentumLoadedRef.current = false;
          });
      }
    };

    if (m.isStyleLoaded()) applyToggle();
    else m.once('load', applyToggle);
  }, [showMomentumHeat]);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div
        ref={mapContainer}
        style={{ width: '100%', height: '100%', borderRadius: 12, overflow: 'hidden' }}
      />
    </div>
  );
}

function overviewToGeoJSON(clusters: CameraOverviewCluster[]) {
  return {
    type: 'FeatureCollection' as const,
    features: clusters.map(c => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [c.lon, c.lat] },
      properties: { count: c.count },
    })),
  };
}
function momentumToGeoJSON(hotspots: MomentumHotspot[]) {
  return {
    type: 'FeatureCollection' as const,
    features: hotspots.map(h => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [h.lon, h.lat] },
      properties: {
        city: h.city,
        state: h.state,
        agency_slug: h.agency_slug || '',
        agency_name: h.agency_name,
        expansion_score: h.expansion_score,
        pushback_score: h.pushback_score,
        intensity: h.intensity,
        category: h.category,
        diffs_count: h.diffs_count,
        radar_count: h.radar_count,
        foias_count: h.foias_count,
        lawsuits_count: h.lawsuits_count,
        reasons: JSON.stringify(h.reasons || []),
      },
    })),
  };
}
function camerasToGeoJSON(cams: (Camera | CameraLocation)[]) {
  return {
    type: 'FeatureCollection' as const,
    features: cams.map(c => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [c.lon, c.lat] },
      properties: {
        id: (c as Camera).id ?? null,
        camera_category: (c as Camera).camera_category ?? 'alpr',
        operator: c.operator ?? 'Unknown',
        confidence: (c as Camera).confidence ?? null,
      },
    })),
  };
}
function emptyLine() {
  return { type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates: [] }, properties: {} };
}
function emptyPoints() {
  return { type: 'FeatureCollection' as const, features: [] };
}
