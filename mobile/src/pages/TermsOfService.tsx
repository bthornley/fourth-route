import React from 'react';
import { ScrollView, View, Text, TouchableOpacity, StyleSheet, Linking } from 'react-native';
import { PageHeader } from '../components/PageHeader';

interface Props {
  navigate: (path: string) => void;
}

export function TermsOfService({ navigate }: Props) {
  return (
    <View style={styles.root}>
      <PageHeader activeRoute="/terms" navigate={navigate} />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text style={styles.pageTitle}>Terms of Service</Text>
        <Text style={styles.updated}>Last updated: December 2026</Text>

        <Text style={styles.lead}>
          Fourth Route is a free, open-source public interest project. These terms are intentionally plain. By using the app, you agree to them.
        </Text>

        <Section title="Free to use">
          <Body>
            Fourth Route is provided free of charge with no subscription, no account, and no payment required. We reserve the right to limit access if the service is abused, but have no plans to charge for access.
          </Body>
        </Section>

        <Section title="Open source license">
          <Body>
            The Fourth Route codebase is released under the <Bold>GNU Affero General Public License v3 (AGPL-3.0)</Bold>. You are free to use, copy, modify, and distribute the software for any purpose — including self-hosting — provided that any modified version you run as a network service is also made available under AGPL-3.0. The full license is available at{' '}
            <Anchor url="https://github.com/bthornley/fourth-route/blob/main/LICENSE">github.com/bthornley/fourth-route</Anchor>.
          </Body>
          <Body>
            <Bold>Commercial use:</Bold> Use of this software in a commercial product or paid service requires a separate commercial license from the copyright holder. Inquire via our{' '}
            <Text style={styles.link} onPress={() => navigate('/contact')}>Contact Form →</Text>
          </Body>
          <Body>
            Camera location data derived from OpenStreetMap is licensed under the <Bold>Open Database License (ODbL)</Bold>, and agency transparency portal data incorporates <Bold>Eyes on Flock</Bold> datasets under <Bold>CC BY-SA 4.0</Bold>. Government public records, FOIA releases, and court dockets are public-domain materials.
          </Body>
        </Section>

        <Section title="Camera, portal & radar accuracy">
          <Body>
            Camera locations, transparency portal diffs, municipal council cancellation radar events, MuckRock FOIA releases, and CourtListener dockets are compiled from OpenStreetMap and automated public-records snapshots. Data may be incomplete, delayed, or superseded since the last sync, and watchlist alert emails are delivered on a best-effort basis without delivery guarantees.
          </Body>
          <Body>
            <Bold>Fourth Route does not guarantee that a privacy route avoids all ALPR cameras.</Bold> The database represents our best available data, not a verified ground-truth record. Use it as an informational tool, not as a guarantee of surveillance-free travel.
          </Body>
        </Section>

        <Section title="Not legal advice">
          <Body>
            Fourth Route provides navigational, transparency, and public-records reference tools for informational purposes only. Nothing in this app — including camera lookups, discovery memos, ticket-contest or defense packet drafts, FOIA/public-records templates, compliance or opt-out notices, statutory summaries, or links to external municipal, court, or third-party websites — constitutes legal advice, nor does using or contacting Fourth Route create an attorney-client relationship.
          </Body>
          <Body>
            Laws, court rules, calibration requirements, and contest deadlines vary by jurisdiction and change over time. You are solely responsible for verifying deadlines, procedures, and accuracy with the relevant agency or court, and should consult a qualified attorney or organizations such as the Electronic Frontier Foundation (eff.org) or the ACLU (aclu.org) for legal advice on any citation, case, or privacy rights question.
          </Body>
        </Section>

        <Section title="Lawful use only">
          <Body>
            You agree to use Fourth Route only for lawful purposes. The app is intended to help people exercise their right to travel without mass surveillance — not to facilitate illegal activity. Using route information to evade law enforcement during criminal conduct is not a permitted use.
          </Body>
        </Section>

        <Section title="Community reports, ground checks & evidence vault">
          <Body>
            If you submit a camera report, a 1-tap <Bold>Ground Check</Bold> verification (active, removed, blocked, or facing direction), or a public record to the <Bold>/evidence</Bold> Vault, you represent that it is made in good faith based on genuine observation or authentic public records. Do not submit false reports, privileged client files, unredacted personal identifiers, or license plate numbers. By submitting, you grant Fourth Route a perpetual, public-interest license to display and redistribute the verified field status or redacted record summary.
          </Body>
        </Section>

        <Section title="Affiliate & partner links">
          <Body>
            Fourth Route includes referral links (such as <Bold>fourthroute.org/slnt</Bold>) to third-party privacy hardware partners including SLNT®. If you purchase gear through a partner referral link, Fourth Route may earn a commission at no additional cost to you to help cover open-source server and mapping infrastructure. Fourth Route does not manufacture, warrant, or fulfill third-party products; purchases are governed by the partner's own terms and policies.
          </Body>
        </Section>

        <Section title="No warranty">
          <Body>
            Fourth Route is provided <Bold>"as is,"</Bold> without warranty of any kind, express or implied. We make no warranty that the service will be uninterrupted, error-free, or that route calculations are accurate for any particular use case.
          </Body>
          <Body>
            To the maximum extent permitted by applicable law, the authors and contributors of Fourth Route are not liable for any damages arising from use of the service, including routing errors, data inaccuracies, service interruptions, missed deadlines, reliance on generated templates or statutory summaries, or third-party external links.
          </Body>
        </Section>

        <Section title="Third-party trademarks & public records">
          <Body>
            "Flock Safety" and all other vendor, manufacturer, product, and agency names referenced in Fourth Route are trademarks or service marks of their respective owners. Fourth Route is an independent, unaffiliated public-interest project; vendor names appear solely for descriptive identification and nominative fair use in connection with publicly sourced camera locations, government transparency portals, and public records.
          </Body>
        </Section>

        <Section title="Service changes">
          <Body>
            Because Fourth Route is open source, even if this hosted instance is discontinued, the codebase remains available for anyone to fork and self-host. We will make reasonable efforts to provide advance notice of significant service changes.
          </Body>
        </Section>

        <Section title="Contact">
          <Body>
            Questions about these terms:{' '}
            <Text style={styles.link} onPress={() => navigate('/contact')}>Contact Form →</Text>
          </Body>
        </Section>

        <View style={styles.footer}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <TouchableOpacity onPress={() => navigate('/privacy')}>
              <Text style={styles.footerLink}>Privacy Policy</Text>
            </TouchableOpacity>
            <Text style={styles.navDot}>·</Text>
            <TouchableOpacity onPress={() => navigate('/contact')}>
              <Text style={styles.footerLink}>Contact Form →</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Body({ children }: { children: React.ReactNode }) {
  return <Text style={styles.body}>{children}</Text>;
}

function Bold({ children }: { children: React.ReactNode }) {
  return <Text style={styles.bold}>{children}</Text>;
}

function Anchor({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <Text style={styles.link} onPress={() => Linking.openURL(url)}>{children}</Text>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0d0d1e', minHeight: '100vh' as any },
  navDot: { color: '#333', fontSize: 12 },

  scroll: { flex: 1 },
  content: { maxWidth: 680, alignSelf: 'center', width: '100%', paddingHorizontal: 24, paddingBottom: 60 },

  pageTitle: { color: '#fff', fontSize: 32, fontWeight: '800', marginTop: 40, marginBottom: 6 },
  updated: { color: '#444', fontSize: 12, marginBottom: 24 },
  lead: { color: '#aaa', fontSize: 16, lineHeight: 26, marginBottom: 8, borderLeftWidth: 2, borderLeftColor: '#E8C97A', paddingLeft: 14 },

  section: { marginTop: 36 },
  sectionTitle: { color: '#E8C97A', fontSize: 13, fontWeight: '700', letterSpacing: 0.5, marginBottom: 12, textTransform: 'uppercase' },
  body: { color: '#aaa', fontSize: 15, lineHeight: 24, marginBottom: 10 },
  bold: { color: '#fff', fontWeight: '600' },
  link: { color: '#7dd3fc', textDecorationLine: 'underline' },

  footer: { marginTop: 48, paddingTop: 24, borderTopWidth: 1, borderTopColor: '#1e1e3a', alignItems: 'center' },
  footerLink: { color: '#E8C97A', fontSize: 13 },
});
