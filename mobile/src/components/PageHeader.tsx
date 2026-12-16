import React, { useState } from 'react';
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';

export type PageRoute =
  | '/portals'
  | '/portals?tab=compliance'
  | '/evidence'
  | '/lockdown'
  | '/about'
  | '/agencies'
  | '/guides'
  | '/privacy'
  | '/terms'
  | '/contact';

interface Props {
  activeRoute: PageRoute;
  navigate: (path: string) => void;
}

interface NavItem {
  label: string;
  route: PageRoute;
  accent: string;
}

const PRIMARY_ITEMS: NavItem[] = [
  { label: '📊 Portals', route: '/portals', accent: '#60a5fa' },
  { label: '🚨 SB 34', route: '/portals?tab=compliance', accent: '#fca5a5' },
  { label: '🔍 Evidence', route: '/evidence', accent: '#c084fc' },
  { label: '🛡️ Lockdown', route: '/lockdown', accent: '#4ade80' },
];

const SECONDARY_ITEMS: NavItem[] = [
  { label: 'Directory', route: '/agencies', accent: '#E8C97A' },
  { label: 'Guides', route: '/guides', accent: '#E8C97A' },
  { label: 'About', route: '/about', accent: '#E8C97A' },
  { label: 'Privacy', route: '/privacy', accent: '#E8C97A' },
  { label: 'Terms', route: '/terms', accent: '#E8C97A' },
  { label: 'Contact', route: '/contact', accent: '#E8C97A' },
];

const EXTERNAL_ITEMS = [
  { label: '📷 @fourthroute ↗', url: 'https://instagram.com/fourthroute' },
  { label: 'GitHub ↗', url: 'https://github.com/bthornley/fourth-route' },
];

/**
 * Shared responsive top navigation header across all non-map pages.
 * Renders a single-row bar on desktop and a two-row bar (1-tap tool strip + collapsible menu) on mobile.
 */
export function PageHeader({ activeRoute, navigate }: Props) {
  const { width } = useWindowDimensions();
  const isCompact = width < 860;
  const [menuOpen, setMenuOpen] = useState(false);

  const handleNav = (route: PageRoute) => {
    setMenuOpen(false);
    navigate(route);
  };

  const secondaryActive = SECONDARY_ITEMS.find(item => item.route === activeRoute);

  return (
    <View style={styles.wrapper}>
      <View style={styles.topRow}>
        <TouchableOpacity
          style={styles.mapBtn}
          onPress={() => {
            setMenuOpen(false);
            navigate('/');
          }}
          accessibilityRole="button"
        >
          <Text style={styles.mapBtnText}>← Map</Text>
        </TouchableOpacity>

        {isCompact ? (
          <TouchableOpacity
            style={[
              styles.menuBtn,
              (menuOpen || Boolean(secondaryActive)) && styles.menuBtnActive,
            ]}
            onPress={() => setMenuOpen(prev => !prev)}
            accessibilityRole="button"
          >
            <Text style={styles.menuBtnText}>
              {menuOpen
                ? '✕ Close'
                : secondaryActive
                  ? `☰ ${secondaryActive.label}`
                  : '☰ More'}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.desktopNav}>
            <View style={styles.desktopGroup}>
              {PRIMARY_ITEMS.map(item => {
                const active = activeRoute === item.route;
                return (
                  <TouchableOpacity
                    key={item.route}
                    onPress={() => handleNav(item.route)}
                    style={[
                      styles.pill,
                      active && {
                        backgroundColor: `${item.accent}22`,
                        borderColor: item.accent,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pillText,
                        { color: item.accent, fontWeight: '700' },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.divider} />

            <View style={styles.desktopGroup}>
              {SECONDARY_ITEMS.map(item => {
                const active = activeRoute === item.route;
                return (
                  <TouchableOpacity
                    key={item.route}
                    onPress={() => handleNav(item.route)}
                    style={[
                      styles.secondaryPill,
                      active && styles.secondaryPillActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.secondaryText,
                        active && styles.secondaryTextActive,
                      ]}
                    >
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}
      </View>

      {isCompact && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.mobileStrip}
        >
          {PRIMARY_ITEMS.map(item => {
            const active = activeRoute === item.route;
            return (
              <TouchableOpacity
                key={item.route}
                onPress={() => handleNav(item.route)}
                style={[
                  styles.mobilePill,
                  active && {
                    backgroundColor: `${item.accent}24`,
                    borderColor: item.accent,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.mobilePillText,
                    { color: item.accent },
                  ]}
                >
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      {isCompact && menuOpen && (
        <View style={styles.drawer}>
          {SECONDARY_ITEMS.map(item => {
            const active = activeRoute === item.route;
            return (
              <TouchableOpacity
                key={item.route}
                onPress={() => handleNav(item.route)}
                style={[
                  styles.drawerItem,
                  active && styles.secondaryPillActive,
                ]}
              >
                <Text
                  style={[
                    styles.drawerText,
                    active && styles.secondaryTextActive,
                  ]}
                >
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          })}
          {EXTERNAL_ITEMS.map(ext => (
            <TouchableOpacity
              key={ext.url}
              onPress={() => {
                setMenuOpen(false);
                Linking.openURL(ext.url);
              }}
              style={styles.drawerItem}
            >
              <Text style={styles.drawerText}>{ext.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderBottomWidth: 1,
    borderBottomColor: '#1e293b',
    backgroundColor: '#0e0f22',
    width: '100%',
    zIndex: 20,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  mapBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#E8C97A66',
    backgroundColor: '#E8C97A14',
    minHeight: 32,
    justifyContent: 'center',
  },
  mapBtnText: {
    color: '#E8C97A',
    fontSize: 13,
    fontWeight: '700',
  },
  desktopNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flex: 1,
    flexWrap: 'wrap',
    gap: 8,
  },
  desktopGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  divider: {
    width: 1,
    height: 18,
    backgroundColor: '#262848',
    marginHorizontal: 2,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#262848',
    backgroundColor: '#13142a',
    minHeight: 30,
    justifyContent: 'center',
  },
  pillText: {
    fontSize: 12.5,
  },
  secondaryPill: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 8,
    minHeight: 30,
    justifyContent: 'center',
  },
  secondaryPillActive: {
    backgroundColor: '#E8C97A18',
    borderWidth: 1,
    borderColor: '#E8C97A66',
  },
  secondaryText: {
    color: '#94a3b8',
    fontSize: 12.5,
    fontWeight: '600',
  },
  secondaryTextActive: {
    color: '#E8C97A',
    fontWeight: '700',
  },
  menuBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#262848',
    backgroundColor: '#13142a',
    minHeight: 32,
    justifyContent: 'center',
  },
  menuBtnActive: {
    borderColor: '#E8C97A66',
    backgroundColor: '#E8C97A14',
  },
  menuBtnText: {
    color: '#cbd5e1',
    fontSize: 12.5,
    fontWeight: '700',
  },
  mobileStrip: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  mobilePill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#262848',
    backgroundColor: '#13142a',
    minHeight: 34,
    justifyContent: 'center',
  },
  mobilePillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  drawer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 12,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
    backgroundColor: '#0b0c1b',
  },
  drawerItem: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#262848',
    backgroundColor: '#13142a',
    minHeight: 34,
    justifyContent: 'center',
  },
  drawerText: {
    color: '#cbd5e1',
    fontSize: 13,
    fontWeight: '600',
  },
});
