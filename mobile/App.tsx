import React, { useState, useCallback, useEffect } from 'react';
import {
  View, Text, StyleSheet, SafeAreaView, Alert, Platform, ScrollView, TouchableOpacity, Linking,
} from 'react-native';
import { MapView } from './src/components/MapView.web';
import { CameraCategory } from './src/services/api';
import { SearchPanel, StateKey, STATE_CONFIG } from './src/components/SearchPanel';
import { RouteInfoSheet } from './src/components/RouteInfoSheet';
import { useRoute } from './src/hooks/useRoute';
import { CameraReportModal } from './src/components/CameraReportModal';
import { AddToHomeScreen } from './src/components/AddToHomeScreen';

import { Analytics } from '@vercel/analytics/react';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { track } from '@vercel/analytics';
import { AboutPage } from './src/pages/AboutPage';
import { LockdownPage } from './src/pages/LockdownPage';
import { PortalsPage } from './src/pages/PortalsPage';
import { EvidencePage } from './src/pages/EvidencePage';
import { PrivacyPolicy } from './src/pages/PrivacyPolicy';
import { TermsOfService } from './src/pages/TermsOfService';
import { ContactPage } from './src/pages/ContactPage';
import seoRoutes from './src/config/seoRoutes.json';

function useNavigator() {
  const [loc, setLoc] = useState(() => ({
    path: typeof window !== 'undefined' ? window.location.pathname || '/' : '/',
    search: typeof window !== 'undefined' ? window.location.search || '' : '',
  }));
  const navigate = useCallback((to: string) => {
    if (typeof window !== 'undefined' && /^\/(agency|agencies|guides)(\/|$)/.test(to)) {
      try {
        track('navigation', { page: to });
      } catch {}
      window.location.assign(to);
      return;
    }
    window.history.pushState(null, '', to);
    const [rawPath, rawSearch] = to.split('#')[0].split('?');
    setLoc({
      path: rawPath || '/',
      search: rawSearch ? `?${rawSearch}` : '',
    });
    try {
      track('navigation', { page: to });
    } catch {}
  }, []);
  useEffect(() => {
    const handler = () =>
      setLoc({
        path: window.location.pathname || '/',
        search: window.location.search || '',
      });
    window.addEventListener('popstate', handler);
    return () => window.removeEventListener('popstate', handler);
  }, []);
  return { path: loc.path, search: loc.search, navigate };
}

function useSyncStatus(): string | null {
  const [label, setLabel] = useState<string | null>(null);
  useEffect(() => {
    const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? 'https://fourth-route-production.up.railway.app';
    fetch(`${API_BASE}/sync/status`)
      .then(r => r.json())
      .then(data => {
        const total: number = data.total_cameras ?? 0;
        const syncs: { finished_at: string; error: string | null }[] = data.recent_syncs ?? [];
        const lastGood = syncs.find((s: any) => !s.error);
        if (!lastGood || !total) return;
        const diffMs = Date.now() - new Date(lastGood.finished_at).getTime();
        const diffDays = Math.floor(diffMs / 86_400_000);
        const age = diffDays === 0 ? 'today'
          : diffDays === 1 ? 'yesterday'
          : `${diffDays}d ago`;
        setLabel(`📡 ${total.toLocaleString()} cameras · synced ${age}`);
      })
      .catch(() => {});
  }, []);
  return label;
}

function SlntRedirect() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try { track('partner_redirect', { partner: 'slnt' }); } catch {}
    const t = setTimeout(() => {
      window.location.replace('https://www.slnt.com/FOURTHROUTE');
    }, 180);
    return () => clearTimeout(t);
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: '#0b0b1a', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Text style={{ color: '#f8fafc', fontSize: 16, fontWeight: '700', marginBottom: 10 }}>
        Redirecting to SLNT® Official Partner Offer…
      </Text>
      <TouchableOpacity onPress={() => Linking.openURL('https://www.slnt.com/FOURTHROUTE')}>
        <Text style={{ color: '#38bdf8', fontSize: 13, fontWeight: '600' }}>Continue to SLNT →</Text>
      </TouchableOpacity>
    </View>
  );
}

export default function App() {
  const { path, search, navigate } = useNavigator();

  // Keep document title, meta description & canonical URL synced on SPA navigation
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const routes = seoRoutes.routes as Record<string, { title: string; description: string }>;
    const normalized = path === '/tools' || path === '/links' ? '/lockdown' : path;
    const meta = routes[normalized] ?? routes['/'];
    document.title = meta.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute('content', meta.description);
    const canonEl = document.querySelector('link[rel="canonical"]');
    if (canonEl) {
      const canonPath = normalized === '/' ? '/' : normalized;
      canonEl.setAttribute('href', `${seoRoutes.siteUrl}${canonPath}`);
    }
  }, [path]);
  const syncStatus = useSyncStatus();

  const {
    loading, error, result, vehicle,
    privacyLine, standardLine, cameras,
    requestRoute, clearRoute,
  } = useRoute();

  const [reportModal, setReportModal] = useState<{ lat: number; lon: number } | null>(null);
  const [flyTo, setFlyTo] = useState<{ lng: number; lat: number; zoom: number; fitAll?: boolean } | undefined>(undefined);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lon: number } | null>(null);
  const [showMomentumHeat, setShowMomentumHeat] = useState(false);
  const [visibleCategories, setVisibleCategories] = useState<Record<CameraCategory, boolean>>({
    alpr: true,
    speed: true,
    red_light: true,
  });

  const toggleCategory = useCallback((cat: CameraCategory) => {
    setVisibleCategories(prev => ({ ...prev, [cat]: !prev[cat] }));
  }, []);

  const handleStateChange = useCallback((s: StateKey) => {
    setFlyTo({ ...STATE_CONFIG[s].center, fitAll: s === 'all' });
  }, []);

  const handleMapLongPress = useCallback((lat: number, lon: number) => {
    setReportModal({ lat, lon });
  }, []);

  // Detect standalone PWA launches from Home Screen & mark installed
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true ||
      document.referrer.includes('android-app://');

    if (isStandalone) {
      try {
        localStorage.setItem('fourth_route_pwa_installed', 'true');
        const hasLoggedFirst = localStorage.getItem('fourth_route_pwa_first_standalone');
        if (!hasLoggedFirst) {
          localStorage.setItem('fourth_route_pwa_first_standalone', 'true');
          const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
          track('pwa_installed', { method: 'first_standalone_launch', os: isIOS ? 'ios' : 'android' });
        }
        track('pwa_session_standalone');
      } catch {}
    }
  }, []);

  // Page routing
  if (path === '/slnt') {
    return <><SlntRedirect /><Analytics /></>;
  }
  if (path === '/about') return <><AboutPage navigate={navigate} /><Analytics /><SpeedInsights /></>;
  if (path === '/portals') return <><PortalsPage navigate={navigate} navSearch={search} /><Analytics /><SpeedInsights /></>;
  if (path === '/evidence') return <><EvidencePage navigate={navigate} /><Analytics /><SpeedInsights /></>;
  if (path === '/lockdown' || path === '/tools' || path === '/links') {
    return <><LockdownPage navigate={navigate} /><Analytics /><SpeedInsights /></>;
  }
  if (path === '/privacy') return <><PrivacyPolicy navigate={navigate} /><Analytics /><SpeedInsights /></>;
  if (path === '/terms') return <><TermsOfService navigate={navigate} /><Analytics /><SpeedInsights /></>;
  if (path === '/contact') return <><ContactPage navigate={navigate} /><Analytics /><SpeedInsights /></>;

  return (
    <>
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        {/* Map fills the screen */}
        <View style={styles.mapArea}>
          <MapView
            privacyLine={privacyLine}
            standardLine={standardLine}
            cameras={cameras}
            onMapLongPress={handleMapLongPress}
            flyTo={flyTo}
            userLocation={userLocation}
            visibleCategories={visibleCategories}
            showMomentumHeat={showMomentumHeat}
          />
        </View>

        {/* Overlaid UI panels */}
        <View style={styles.overlay}>
          {/* Search panel at top */}
          <SearchPanel
            onRoute={(...args) => {
              setPanelCollapsed(true);
              requestRoute(...args);
            }}
            onClear={() => {
              setPanelCollapsed(false);
              clearRoute();
            }}
            loading={loading}
            onAbout={() => navigate('/about')}
            onStateChange={handleStateChange}
            hasRoute={!!result}
            collapsed={panelCollapsed}
            onToggleCollapsed={setPanelCollapsed}
          />

          {/* Error banner */}
          {error && (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>⚠️ {error}</Text>
            </View>
          )}

          {/* Route info sheet when result is available */}
          {result && !loading && (
            <RouteInfoSheet
              result={result}
              vehicle={vehicle}
              onClear={() => {
                setUserLocation(null);
                clearRoute();
              }}
              onOpenLockdown={() => navigate('/lockdown')}
              onUserLocationChange={setUserLocation}
            />
          )}

          {/* Unified centered bottom dock: camera filter pills + footer links + sync badge */}
          {!result && (
          <View style={styles.bottomDock} pointerEvents="box-none">
            {showMomentumHeat && (
              <View style={styles.syncBadge}>
                <Text style={[styles.syncBadgeText, { color: '#e2e8f0' }]}>
                  🔴 Expanding · 🟡 Contested · 🟢 Council Pushback / Cancelled (tap dot for details)
                </Text>
              </View>
            )}
            <View style={styles.cameraFilterRow}>
              {(
                [
                  ['alpr', 'ALPR', '#E74C3C'],
                  ['speed', 'Speed', '#f59e0b'],
                  ['red_light', 'Red-Light', '#a855f7'],
                ] as [CameraCategory, string, string][]
              ).map(([key, label, color]) => {
                const on = visibleCategories[key];
                return (
                  <TouchableOpacity
                    key={key}
                    onPress={() => toggleCategory(key)}
                    activeOpacity={0.75}
                    style={[
                      styles.cameraFilterPill,
                      {
                        borderColor: on ? color : '#334155',
                        backgroundColor: on ? `${color}26` : 'rgba(13,13,30,0.82)',
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.cameraFilterDot,
                        { backgroundColor: color, opacity: on ? 1 : 0.35 },
                      ]}
                    />
                    <Text style={[styles.cameraFilterText, !on && styles.cameraFilterTextOff]}>
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                onPress={() => {
                  const next = !showMomentumHeat;
                  setShowMomentumHeat(next);
                  try { track('momentum_heatmap_toggled', { active: next }); } catch {}
                }}
                activeOpacity={0.75}
                style={[
                  styles.cameraFilterPill,
                  {
                    borderColor: showMomentumHeat ? '#10b981' : '#334155',
                    backgroundColor: showMomentumHeat ? 'rgba(16,185,129,0.24)' : 'rgba(13,13,30,0.82)',
                  },
                ]}
              >
                <Text style={[styles.cameraFilterText, !showMomentumHeat && { color: '#cbd5e1' }]}>
                  🔥 Momentum Heat
                </Text>
              </TouchableOpacity>
            </View>

            <View style={styles.footer} pointerEvents="box-none">
              {[
                ['About', '/about'],
                ['Privacy', '/privacy'],
                ['Terms', '/terms'],
                ['Contact', '/contact'],
              ].map(([label, path]) => (
                <TouchableOpacity key={path} onPress={() => navigate(path)}>
                  <Text style={styles.footerLink}>{label}</Text>
                </TouchableOpacity>
              ))}
              <TouchableOpacity onPress={() => navigate('/portals')}>
                <Text style={[styles.footerLink, { color: '#60a5fa' }]}>📊 Portals</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => navigate('/evidence')}>
                <Text style={[styles.footerLink, { color: '#c084fc' }]}>🔎 Evidence</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => navigate('/lockdown')}>
                <Text style={[styles.footerLink, { color: '#4ade80' }]}>🛡️ Lockdown</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => Linking.openURL('https://www.fourthroute.org/slnt')}>
                <Text style={[styles.footerLink, { color: '#38bdf8' }]}>📵 SLNT®</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => Linking.openURL('https://ko-fi.com/fourthroute')}>
                <Text style={[styles.footerLink, { color: '#E8C97A' }]}>☕ Donate</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={() => Linking.openURL('https://instagram.com/fourthroute')}>
                <Text style={[styles.footerLink, { color: '#f472b6' }]}>📷 @fourthroute</Text>
              </TouchableOpacity>
            </View>

            {syncStatus && (
              <View style={styles.syncBadge} pointerEvents="none">
                <Text style={styles.syncBadgeText}>{syncStatus}</Text>
              </View>
            )}
          </View>
          )}
        </View>
      </View>
    </SafeAreaView>
    {reportModal && (
      <CameraReportModal
        visible={!!reportModal}
        lat={reportModal.lat}
        lon={reportModal.lon}
        onSubmit={async (lat, lon, operator, notes, placementType, facingDirection, cameraCategory) => {
          const { reportCamera } = await import('./src/services/api');
          await reportCamera(lat, lon, operator, notes, placementType, facingDirection, cameraCategory);
          try {
            track('camera_reported', {
              camera_category: cameraCategory || 'alpr',
              operator: operator || 'unknown',
              placement_type: placementType || 'unspecified',
            });
          } catch {}
        }}
        onClose={() => setReportModal(null)}
      />
    )}
    <AddToHomeScreen />
    <Analytics />
    <SpeedInsights />
  </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0d0d1e' },
  container: { flex: 1 },
  mapArea: {
    ...StyleSheet.absoluteFillObject,
  },
  overlay: {
    position: 'absolute' as any,
    top: 0, left: 0, right: 0, bottom: 0,
    pointerEvents: 'box-none' as any,
  },
  errorBanner: {
    backgroundColor: '#E74C3C22',
    borderWidth: 1, borderColor: '#E74C3C',
    borderRadius: 10, margin: 10, padding: 10,
  },
  errorText: { color: '#E74C3C', fontSize: 13 },
  bottomDock: {
    position: 'absolute' as any,
    bottom: 48,
    left: 8,
    right: 8,
    alignItems: 'center',
    gap: 6,
  },
  cameraFilterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(13,13,30,0.88)',
    borderWidth: 1,
    borderColor: '#2a2a4a',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  cameraFilterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  cameraFilterDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  cameraFilterText: {
    color: '#f8fafc',
    fontSize: 11,
    fontWeight: '700',
  },
  cameraFilterTextOff: {
    color: '#64748b',
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 5,
    alignItems: 'center',
  },
  footerLink: {
    color: '#cbd5e1',
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 6.5,
    paddingVertical: 4,
    backgroundColor: 'rgba(13,13,30,0.84)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2a2a4a',
    overflow: 'hidden' as any,
  },
  syncBadge: {
    backgroundColor: 'rgba(13,13,30,0.82)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#2a2a4a',
  },
  syncBadgeText: { color: '#aaa', fontSize: 10, letterSpacing: 0.2 },
});
