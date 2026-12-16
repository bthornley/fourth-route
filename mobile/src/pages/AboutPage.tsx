import React, { useState, useEffect } from 'react';
import { ScrollView, View, Text, TouchableOpacity, StyleSheet, Linking } from 'react-native';
import { PARTNERS, PARTNER_PROMO_CODE } from '../config/partners';

interface Props {
  navigate: (path: string) => void;
}

export function AboutPage({ navigate }: Props) {
  return (
    <View style={styles.root}>
      {/* Nav */}
      <View style={styles.nav}>
        <TouchableOpacity onPress={() => navigate('/')} style={styles.navBack}>
          <Text style={styles.navBackText}>← Map</Text>
        </TouchableOpacity>
        <View style={styles.navLinks}>
          <TouchableOpacity onPress={() => navigate('/portals')}>
            <Text style={[styles.navLink, { color: '#60a5fa', fontWeight: '700' }]}>📊 Portals</Text>
          </TouchableOpacity>
          <Text style={styles.navDot}>·</Text>
          <TouchableOpacity onPress={() => navigate('/evidence')}>
            <Text style={[styles.navLink, { color: '#38bdf8', fontWeight: '700' }]}>🔍 Evidence</Text>
          </TouchableOpacity>
          <Text style={styles.navDot}>·</Text>
          <TouchableOpacity onPress={() => navigate('/lockdown')}>
            <Text style={[styles.navLink, { color: '#4ade80', fontWeight: '700' }]}>🛡️ Lockdown</Text>
          </TouchableOpacity>
          <Text style={styles.navDot}>·</Text>
          <TouchableOpacity onPress={() => navigate('/privacy')}>
            <Text style={styles.navLink}>Privacy Policy</Text>
          </TouchableOpacity>
          <Text style={styles.navDot}>·</Text>
          <TouchableOpacity onPress={() => navigate('/terms')}>
            <Text style={styles.navLink}>Terms</Text>
          </TouchableOpacity>
          <Text style={styles.navDot}>·</Text>
          <TouchableOpacity onPress={() => navigate('/contact')}>
            <Text style={styles.navLink}>Contact</Text>
          </TouchableOpacity>
          <Text style={styles.navDot}>·</Text>
          <TouchableOpacity onPress={() => Linking.openURL('https://instagram.com/fourthroute')}>
            <Text style={styles.navLink}>Instagram ↗</Text>
          </TouchableOpacity>
          <Text style={styles.navDot}>·</Text>
          <TouchableOpacity onPress={() => Linking.openURL('https://github.com/bthornley/fourth-route')}>
            <Text style={styles.navLink}>GitHub ↗</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>

        {/* Hero */}
        <View style={styles.hero}>
          <Text style={styles.heroEmoji}>⚖️</Text>
          <Text style={styles.heroTitle}>Fourth Route</Text>
          <Text style={styles.heroTagline}>Navigate within your 4th Amendment rights</Text>
          <Text style={styles.heroSub}>158,000+ cameras mapped · 50-state privacy routing, police & retail audits, evidence discovery, and FOIA tools</Text>
          <TouchableOpacity style={styles.heroBtn} onPress={() => navigate('/')}>
            <Text style={styles.heroBtnText}>Open the map →</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.divider} />

        {/* What is ALPR */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>The problem</Text>
          <Text style={styles.sectionTitle}>Your plate is logged every time you drive past a camera</Text>
          <Text style={styles.body}>
            Automated License Plate Readers (ALPRs) photograph every vehicle that passes — at neighborhood entrances, shopping centers, school zones, highway on-ramps. The image is timestamped, geotagged, and uploaded instantly to a searchable database.
          </Text>
          <Text style={styles.body}>
            This data is retained for months or years and shared across thousands of law enforcement agencies — with no warrant, no probable cause, and no notification to you. Commercial vendors operate roadside ALPR networks alongside expanding <Text style={styles.highlight}>FOIA-exempt corporate retail parking-lot grids</Text> and automated <Text style={styles.highlight}>speed and red-light/RTOR enforcement corridors</Text> that issue automated citations with minimal transparency.
          </Text>
          <Text style={styles.body}>
            A Brookings Institution analysis found ALPR deployments are <Text style={styles.highlight}>2.3× denser in majority-Black and Latino neighborhoods</Text> — surveillance concentrated where it is least consented to.
          </Text>
        </View>

        {/* Why these states */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Why these states</Text>
          <Text style={styles.sectionTitle}>We prioritize places that are fighting back</Text>
          <Text style={styles.body}>
            Fourth Route deliberately expands to states where residents, legislatures, and local governments are actively pushing back against mass ALPR surveillance — making our tool most relevant where the political moment is live.
          </Text>
          {[
            ['🎰 Nevada', '650+ cameras mapped across Las Vegas, Clark County, and Reno. Real-time camera avoidance routing live for Vegas and CA-NV cross-state corridors.'],
            ['🌵 Arizona', '2,700+ cameras mapped statewide across Phoenix metro, Scottsdale, Mesa, Tempe, and Tucson where municipal Flock networks are under heightened community scrutiny.'],
            ['⚖️ Washington', 'Passed SB 6002 requiring a court-issued probable cause warrant for law enforcement to access ALPR data held by private vendors — the strongest ALPR privacy law in the country.'],
            ['🏛️ Oregon', 'State law gives residents the right to sue ALPR vendors directly and limits data retention to 30 days. Lawmakers are considering a full ban.'],
            ['🤠 Texas', '14+ cities and counties have canceled Flock Safety contracts and shut off 900+ cameras after the state blocked ALPR funding. Includes Plano, Kendall County, and others.'],
            ['🌅 California', '16,200 cameras mapped statewide — the original dataset and densest ALPR network in the US, with documented use for immigration enforcement and protest tracking.'],
          ].map(([icon, desc]) => (
            <View key={icon as string} style={styles.stateCard}>
              <Text style={styles.stateIcon}>{icon}</Text>
              <Text style={styles.stateDesc}>{desc}</Text>
            </View>
          ))}
        </View>

        {/* Concrete example */}
        <View style={styles.exampleCard}>
          <Text style={styles.exampleLabel}>Verified 40m Road-Corridor Example</Text>
          <Text style={styles.exampleRoute}>Downtown Oakland → Fruitvale</Text>
          <View style={styles.exampleRow}>
            <View style={styles.exampleStat}>
              <Text style={styles.exampleNum}>26</Text>
              <Text style={styles.exampleDesc}>cameras on fastest route</Text>
            </View>
            <View style={styles.exampleArrow}><Text style={styles.exampleArrowText}>→</Text></View>
            <View style={styles.exampleStat}>
              <Text style={[styles.exampleNum, { color: '#4ade80' }]}>25</Text>
              <Text style={styles.exampleDesc}>avoided by Fourth Route</Text>
            </View>
            <View style={styles.exampleArrow}><Text style={styles.exampleArrowText}>+</Text></View>
            <View style={styles.exampleStat}>
              <Text style={[styles.exampleNum, { color: '#E8C97A' }]}>+2.8 min</Text>
              <Text style={styles.exampleDesc}>time overhead</Text>
            </View>
          </View>
          <Text style={styles.exampleFootnote}>1 camera remains near the destination endpoint. The privacy route is 0.39 miles shorter than the standard route.</Text>
        </View>

        {/* How it works */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>How it works</Text>
          <Text style={styles.sectionTitle}>Two routes. One choice.</Text>
          <Text style={styles.body}>
            Enter an origin and destination. Fourth Route calculates two paths using the Valhalla open-source routing engine:
          </Text>
          {[
            ['Standard route', 'The fastest available path, shown for comparison'],
            ['Privacy route', 'A camera-minimizing alternative computed via iterative 40m polygon exclusion passes'],
          ].map(([label, desc]) => (
            <View key={label} style={styles.bullet}>
              <Text style={styles.bulletLabel}>{label}</Text>
              <Text style={styles.bulletDesc}>{desc}</Text>
            </View>
          ))}
          <Text style={styles.body}>
            Camera counts are computed by decoding the route polyline to a geographic linestring and running a PostGIS <Text style={styles.code}>ST_DWithin</Text> spatial query — counting only cameras within 40 meters of the actual road geometry you drive on.
          </Text>
          <Text style={styles.body}>
            <Text style={styles.highlight}>158,000+ ALPR, speed, and red-light/RTOR cameras</Text> are mapped across all 50 US states and Washington, D.C., paired with 1,528 verified law enforcement transparency portals, retail surveillance audits, MuckRock FOIAs, CourtListener dockets, and Brady/ticket-contest discovery tools.
          </Text>
        </View>

        {/* Full Platform Suite */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Platform suite</Text>
          <Text style={styles.sectionTitle}>Four integrated privacy & civic accountability tools</Text>
          {[
            {
              icon: '🗺️ Camera-Avoidance Routing & Alerts',
              color: '#E8C97A',
              desc: 'Toggle avoidance independently across ALPR, Speed, and Red-Light/RTOR cameras in all 50 states + D.C., with turn-by-turn navigation, voice chimes, and community sightings.',
              cta: 'Open Map →',
              path: '/',
            },
            {
              icon: '📊 Agency & Retail Accountability Hub',
              color: '#60a5fa',
              desc: 'Audit 1,528 police transparency portals, flag CA SB 34 out-of-state sharing and retention overruns, inspect FOIA-exempt retail ALPR scorecards, track contract cancellations, and generate FOIA or ticket-contest packets.',
              cta: 'Open Portals Hub →',
              path: '/portals',
            },
            {
              icon: '🔍 Evidence & Discovery Lookup',
              color: '#38bdf8',
              desc: 'Query any address or intersection to cross-reference nearby ALPR/enforcement sensors, hidden police search logs, MuckRock FOIAs, and CourtListener dockets — and draft Brady/subpoena discovery memos.',
              cta: 'Open Evidence Lookup →',
              path: '/evidence',
            },
            {
              icon: '🛡️ 4-Layer Commuter Lockdown',
              color: '#4ade80',
              desc: 'Defense-in-depth guide pairing optical camera routing with Faraday RF isolation, commercial data-broker opt-outs, and zero-history navigation.',
              cta: 'Open Lockdown Guide →',
              path: '/lockdown',
            },
          ].map(tool => (
            <View key={tool.icon} style={[styles.stateCard, { borderLeftColor: tool.color }]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.stateIcon, { color: tool.color, marginBottom: 4 }]}>{tool.icon}</Text>
                <Text style={[styles.stateDesc, { marginBottom: 8 }]}>{tool.desc}</Text>
                <TouchableOpacity onPress={() => navigate(tool.path)}>
                  <Text style={[styles.link, { color: tool.color, fontWeight: '600', fontSize: 13 }]}>{tool.cta}</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </View>

        {/* Who it's for */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Who it's for</Text>
          <Text style={styles.sectionTitle}>Anyone who drives on public roads</Text>
          {[
            ['🔒 Privacy-conscious drivers', 'Exercising the right to travel without mass surveillance logging every movement'],
            ['⚠️ Domestic violence survivors', 'Abusers with law enforcement contacts or data broker access can track movements through ALPR systems — avoidance routing is a safety tool'],
            ['📰 Journalists & whistleblowers', 'Professionals who need to meet sources without leaving a commercially available trail'],
            ['⚖️ Defense counsel & cited drivers', 'Audit arrest or citation intersections for nearby sensors, calibration records, hidden search logs, CourtListener dockets, and Brady/ticket-contest packets'],
            ['🏛️ Researchers & civic organizers', 'Verify local agency sharing networks, CA SB 34 / retention-cap violations, retail tracking grids, and vendor contracts with ready-to-file FOIA drafts'],
            ['✊ Activists & organizers', 'People vulnerable to targeted tracking during protests, political organizing, or visits to reproductive health clinics'],
          ].map(([icon, desc]) => (
            <View key={icon as string} style={styles.personCard}>
              <Text style={styles.personIcon}>{icon}</Text>
              <Text style={styles.personDesc}>{desc}</Text>
            </View>
          ))}
        </View>

        {/* Open source */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Open source</Text>
          <Text style={styles.sectionTitle}>Every line of code is public</Text>
          <Text style={styles.body}>
            Fourth Route is released under the <Text style={styles.highlight}>GNU Affero General Public License v3 (AGPL-3.0)</Text>. The full codebase — API, routing engine configuration, mobile app, camera ETL pipeline — is published at{' '}
            <Text style={styles.link} onPress={() => Linking.openURL('https://github.com/bthornley/fourth-route')}>
              github.com/bthornley/fourth-route
            </Text>.
          </Text>
          <Text style={styles.body}>
            Anyone can fork it, audit it, self-host it for their city, or adapt it for another country. The camera database schema and ETL pipeline are designed to run anywhere Overpass API has data — which is most of the world.
          </Text>
          {[
            ['FastAPI + Python', 'REST API and routing logic'],
            ['Valhalla', 'Open-source routing engine (Linux Foundation)'],
            ['PostGIS + Supabase', 'Spatial camera database'],
            ['Civic & FOIA ETL', 'Weekly syncs from OpenStreetMap (ODbL), municipal speed/RTOR datasets, Eyes on Flock (CC BY-SA 4.0), MuckRock, CourtListener & USAspending'],
            ['React Native + Expo', 'Cross-platform mobile and web app'],
            ['MapLibre GL', 'Open-source map rendering'],
          ].map(([tech, desc]) => (
            <View key={tech as string} style={styles.techRow}>
              <Text style={styles.techName}>{tech}</Text>
              <Text style={styles.techDesc}>{desc}</Text>
            </View>
          ))}
        </View>

        {/* Privacy */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Your privacy</Text>
          <Text style={styles.sectionTitle}>We collect nothing about you</Text>
          {[
            'No user accounts or logins',
            'No route history or search queries stored',
            'No application IP logging or database tracking',
            'No ongoing location tracking (routes are processed ephemerally in RAM)',
            'No tracking cookies or advertising SDKs',
          ].map(item => (
            <View key={item} style={styles.checkRow}>
              <Text style={styles.checkMark}>✓</Text>
              <Text style={styles.checkText}>{item}</Text>
            </View>
          ))}
          <Text style={[styles.body, { marginTop: 12 }]}>
            Vercel Analytics collects aggregate page view counts — no individual user data. Address searches are proxied server-side to protect your IP.{' '}
            <Text style={styles.link} onPress={() => navigate('/privacy')}>Full privacy policy →</Text>
          </Text>
        </View>

        {/* 4-Layer Commuter Lockdown Toolkit */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Defense-in-Depth</Text>
          <Text style={styles.sectionTitle}>The 4-Layer Commuter Privacy Lockdown</Text>
          <Text style={styles.body}>
            Bypassing optical license plate cameras is Layer 01. To protect your commute against roadside cellular IMSI catchers, Bluetooth/Wi-Fi MAC sniffers, and commercial data brokers that tie plate scans to your home address, we maintain a complete{' '}
            <Text style={styles.link} onPress={() => navigate('/lockdown')}>
              4-Layer Commuter Lockdown Guide →
            </Text>
          </Text>
          {[
            ['🛡️ Layer 01 · Fourth Route', 'Free, open-source avoidance routing across 158,000+ ALPR, speed & red-light cameras, 1,528 police transparency portals, and discovery/FOIA self-help tools.'],
            ['📵 Layer 02 · SLNT® (@goslnt)', `The analog off switch: patented Silent Pocket® Faraday sleeves blocking Cellular, Wi-Fi, Bluetooth, GPS & RFID so your device only connects when you choose (${PARTNERS.slnt.offerBadge}).`],
            ['🧹 Layer 03 · Data Broker Opt-Out Hygiene', 'Sever the license-plate-to-home-address lookup chain across LexisNexis and commercial people-search brokers using direct CCPA/state privacy opt-outs.'],
            ['📋 Layer 04 · Ephemeral Turn-by-Turn', 'Use Fourth Route\u2019s built-in Turn-by-Turn step list or offline open-source maps so Big Tech navigation apps never log your route history.'],
          ].map(([icon, desc]) => (
            <View key={icon as string} style={styles.stateCard}>
              <Text style={styles.stateIcon}>{icon}</Text>
              <Text style={styles.stateDesc}>{desc}</Text>
            </View>
          ))}
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
            <TouchableOpacity
              style={[styles.heroBtn, { backgroundColor: '#4ade80' }]}
              onPress={() => navigate('/lockdown')}
            >
              <Text style={styles.heroBtnText}>Open 4-Layer Lockdown Guide →</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.heroBtn, { backgroundColor: '#13132b', borderWidth: 1, borderColor: '#38bdf8' }]}
              onPress={() => Linking.openURL(PARTNERS.slnt.url)}
            >
              <Text style={[styles.heroBtnText, { color: '#38bdf8' }]}>{PARTNERS.slnt.shortPillLabel} ↗</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Support */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Support</Text>
          <Text style={styles.sectionTitle}>Help keep Fourth Route online & independent</Text>
          <Text style={styles.body}>
            Fourth Route has no corporate sponsors, no ad tracking, and no subscriptions. If this tool helps you navigate with privacy, consider chipping in to help cover monthly server, tile CDN, and routing compute costs:
          </Text>
          <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap', marginTop: 6, marginBottom: 8 }}>
            <TouchableOpacity
              style={styles.heroBtn}
              onPress={() => Linking.openURL('https://ko-fi.com/fourthroute')}
            >
              <Text style={styles.heroBtnText}>Support on Ko-fi ☕</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.heroBtn, { backgroundColor: '#1a1a36', borderWidth: 1, borderColor: '#f472b6' }]}
              onPress={() => Linking.openURL('https://instagram.com/fourthroute')}
            >
              <Text style={[styles.heroBtnText, { color: '#f472b6' }]}>Follow @fourthroute 📷</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>Fourth Route is a free, open-source public interest project.</Text>
          <Text style={styles.footerText}>AGPL-3.0 License · Camera data: OpenStreetMap (ODbL) + public records</Text>
          <View style={styles.footerLinks}>
            <TouchableOpacity onPress={() => navigate('/portals')}>
              <Text style={[styles.footerLink, { color: '#60a5fa' }]}>📊 Portals</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => navigate('/evidence')}>
              <Text style={[styles.footerLink, { color: '#38bdf8' }]}>🔍 Evidence</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => navigate('/lockdown')}>
              <Text style={[styles.footerLink, { color: '#4ade80' }]}>🛡️ Lockdown</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => navigate('/privacy')}>
              <Text style={styles.footerLink}>Privacy Policy</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => navigate('/terms')}>
              <Text style={styles.footerLink}>Terms of Service</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => navigate('/contact')}>
              <Text style={styles.footerLink}>Contact</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => Linking.openURL('https://ko-fi.com/fourthroute')}>
              <Text style={[styles.footerLink, { color: '#E8C97A' }]}>☕ Ko-fi</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => Linking.openURL('https://instagram.com/fourthroute')}>
              <Text style={[styles.footerLink, { color: '#f472b6' }]}>📷 Instagram</Text>
            </TouchableOpacity>
            <Text style={styles.footerDot}>·</Text>
            <TouchableOpacity onPress={() => Linking.openURL('https://github.com/bthornley/fourth-route')}>
              <Text style={styles.footerLink}>GitHub</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0d0d1e', minHeight: '100vh' as any },
  nav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#1e1e3a', backgroundColor: '#0d0d1edd' },
  navBack: {},
  navBackText: { color: '#E8C97A', fontSize: 14, fontWeight: '600' },
  navLinks: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' },
  navLink: { color: '#666', fontSize: 12 },
  navDot: { color: '#333', fontSize: 12 },

  scroll: { flex: 1 },
  content: { maxWidth: 720, alignSelf: 'center', width: '100%', paddingHorizontal: 24, paddingBottom: 60 },

  hero: { alignItems: 'center', paddingTop: 64, paddingBottom: 48 },
  heroEmoji: { fontSize: 48, marginBottom: 12 },
  heroTitle: { color: '#fff', fontSize: 36, fontWeight: '800', letterSpacing: 0.5, marginBottom: 10, textAlign: 'center' },
  heroTagline: { color: '#E8C97A', fontSize: 16, fontWeight: '500', textAlign: 'center', marginBottom: 28, lineHeight: 24 },
  heroBtn: { backgroundColor: '#E8C97A', paddingHorizontal: 28, paddingVertical: 12, borderRadius: 24 },
  heroBtnText: { color: '#0d0d1e', fontSize: 15, fontWeight: '700' },
  heroSub: { color: '#666', fontSize: 13, textAlign: 'center', marginBottom: 24 },

  divider: { height: 1, backgroundColor: '#1e1e3a', marginVertical: 8 },

  section: { marginVertical: 32 },
  sectionLabel: { color: '#E8C97A', fontSize: 11, fontWeight: '700', letterSpacing: 1.5, textTransform: 'uppercase', marginBottom: 8 },
  sectionTitle: { color: '#fff', fontSize: 22, fontWeight: '700', marginBottom: 16, lineHeight: 30 },
  body: { color: '#aaa', fontSize: 15, lineHeight: 24, marginBottom: 12 },
  highlight: { color: '#fff', fontWeight: '600' },
  code: { color: '#7dd3fc', fontFamily: 'monospace' },
  link: { color: '#E8C97A', textDecorationLine: 'underline' },

  exampleCard: { backgroundColor: '#111127', borderWidth: 1, borderColor: '#2a2a4a', borderRadius: 16, padding: 24, marginVertical: 8 },
  exampleLabel: { color: '#555', fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.2, marginBottom: 6 },
  exampleRoute: { color: '#fff', fontSize: 16, fontWeight: '700', marginBottom: 20 },
  exampleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', marginBottom: 16 },
  exampleStat: { alignItems: 'center', flex: 1 },
  exampleNum: { color: '#fff', fontSize: 28, fontWeight: '800' },
  exampleDesc: { color: '#555', fontSize: 11, textAlign: 'center', marginTop: 4 },
  exampleArrow: { paddingHorizontal: 4 },
  exampleArrowText: { color: '#333', fontSize: 20 },
  exampleFootnote: { color: '#555', fontSize: 12, textAlign: 'center', lineHeight: 18 },

  bullet: { backgroundColor: '#111127', borderLeftWidth: 2, borderLeftColor: '#E8C97A', paddingLeft: 14, paddingVertical: 10, marginBottom: 10, borderRadius: 4 },
  bulletLabel: { color: '#fff', fontSize: 14, fontWeight: '600', marginBottom: 2 },
  bulletDesc: { color: '#888', fontSize: 13 },

  personCard: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 14, backgroundColor: '#111127', borderRadius: 12, padding: 14, gap: 12 },
  personIcon: { fontSize: 22, marginTop: 1 },
  personDesc: { color: '#aaa', fontSize: 14, lineHeight: 20, flex: 1 },
  stateCard:  { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12, backgroundColor: '#111127', borderRadius: 12, padding: 14, gap: 12, borderLeftWidth: 3, borderLeftColor: '#E8C97A' },
  stateIcon:  { color: '#E8C97A', fontSize: 14, fontWeight: '700', minWidth: 90 },
  stateDesc:  { color: '#aaa', fontSize: 13, lineHeight: 20, flex: 1 },

  techRow: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#1e1e3a', paddingVertical: 10, gap: 12 },
  techName: { color: '#7dd3fc', fontSize: 13, fontWeight: '600', width: 160 },
  techDesc: { color: '#666', fontSize: 13, flex: 1 },

  checkRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8, gap: 10 },
  checkMark: { color: '#4ade80', fontSize: 15, fontWeight: '700' },
  checkText: { color: '#aaa', fontSize: 14 },

  footer: { marginTop: 48, paddingTop: 24, borderTopWidth: 1, borderTopColor: '#1e1e3a', alignItems: 'center', gap: 8 },
  footerText: { color: '#444', fontSize: 12, textAlign: 'center' },
  footerLinks: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap', justifyContent: 'center' },
  footerLink: { color: '#555', fontSize: 12 },
  footerDot: { color: '#333', fontSize: 12 },
});
