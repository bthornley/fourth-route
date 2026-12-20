import React, { useState, useEffect, useCallback } from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Linking,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { track } from '@vercel/analytics';
import {
  geocodeSearch,
  lookupEvidence,
  submitEvidenceRecord,
  EvidenceLookupResponse,
  EvidenceSubmissionRecord,
} from '../services/api';
import { PageHeader } from '../components/PageHeader';
import { ProMonitorForm } from '../components/ProMonitorForm';
import {
  buildEvidenceDiscoveryMemo,
  downloadTextFile,
  openPrintableCaseExhibit,
} from '../utils/defensePackets';

interface Props {
  navigate: (path: string) => void;
}

const PRESET_LOCATIONS = [
  { label: 'Long Beach AB 645 Corridor', q: 'Long Beach Blvd & 70th St, Long Beach, CA', lat: 33.8755, lon: -118.1945 },
  { label: 'El Cajon, CA (SB 34 Audit)', q: 'E Main St, El Cajon, CA', lat: 32.7948, lon: -116.9625 },
  { label: 'Everett, WA (30d vs 21d Cap)', q: 'Hewitt Ave, Everett, WA', lat: 47.979, lon: -122.2021 },
  { label: 'Downtown San Diego (Terminated)', q: 'Broadway, San Diego, CA', lat: 32.7157, lon: -117.1611 },
];

export function EvidencePage({ navigate }: Props) {
  const [query, setQuery] = useState('');
  const [radiusM, setRadiusM] = useState<number>(800);
  const [activeLabel, setActiveLabel] = useState<string>('');
  const [activeCoords, setActiveCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [data, setData] = useState<EvidenceLookupResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMemo, setShowMemo] = useState(false);
  const [copiedMemo, setCopiedMemo] = useState(false);
  const [showCaseFields, setShowCaseFields] = useState(false);
  const [caseNumber, setCaseNumber] = useState('');
  const [clientMatter, setClientMatter] = useState('');
  const [incidentDate, setIncidentDate] = useState('');
  const [showVaultForm, setShowVaultForm] = useState(false);
  const [vaultType, setVaultType] = useState<EvidenceSubmissionRecord['record_type']>('foia_response');
  const [vaultTitle, setVaultTitle] = useState('');
  const [vaultSummary, setVaultSummary] = useState('');
  const [vaultUrl, setVaultUrl] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultMsg, setVaultMsg] = useState<string | null>(null);

  const runLookup = useCallback(async (lat: number, lon: number, rad: number, label: string) => {
    setLoading(true);
    setError(null);
    setActiveCoords({ lat, lon });
    setActiveLabel(label);
    try {
      const res = await lookupEvidence(lat, lon, rad);
      setData(res);
      if (typeof window !== 'undefined' && window.location.pathname === '/evidence') {
        window.history.replaceState(null, '', `/evidence?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&r=${rad}`);
      }
      try {
        track('evidence_lookup_run', { radius_m: rad, cameras_found: res.summary.total_cameras });
      } catch {}
    } catch (e: any) {
      setError(e?.message || 'Unable to run discovery lookup right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    const lat = parseFloat(sp.get('lat') || '');
    const lon = parseFloat(sp.get('lon') || '');
    const r = parseInt(sp.get('r') || '', 10);
    const useRad = [400, 800, 1600, 3200].includes(r) ? r : 800;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      setRadiusM(useRad);
      runLookup(lat, lon, useRad, `${lat.toFixed(5)}, ${lon.toFixed(5)}`);
    }
  }, [runLookup]);

  const handleSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    // Allow direct "lat, lon" input
    const coordMatch = trimmed.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (coordMatch) {
      const lat = parseFloat(coordMatch[1]);
      const lon = parseFloat(coordMatch[2]);
      await runLookup(lat, lon, radiusM, `${lat.toFixed(5)}, ${lon.toFixed(5)}`);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const hits = await geocodeSearch(trimmed);
      if (!hits || hits.length === 0) {
        setError('No matching intersection or address found. Try adding city & state.');
        setLoading(false);
        return;
      }
      const first = hits[0];
      await runLookup(parseFloat(first.lat), parseFloat(first.lon), radiusM, first.display_name || trimmed);
    } catch (e: any) {
      setError(e?.message || 'Address lookup failed.');
      setLoading(false);
    }
  };

  const memoPayload = data
    ? {
        label: activeLabel,
        caseNumber: caseNumber.trim() || undefined,
        clientMatter: clientMatter.trim() || undefined,
        incidentDate: incidentDate.trim() || undefined,
        lat: data.lat,
        lon: data.lon,
        radius_m: data.radius_m,
        summary: data.summary as any,
        cameras: data.cameras,
        agencies: data.agencies,
        court_cases: data.court_cases,
        incidents: data.incidents,
        foia_requests: data.foia_requests,
      }
    : null;

  const memoText = memoPayload ? buildEvidenceDiscoveryMemo(memoPayload) : '';

  return (
    <View style={styles.root}>
      <PageHeader activeRoute="/evidence" navigate={navigate} />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <View style={styles.statusPill}>
            <Text style={styles.statusPillText}>
              ⚖️ PUBLIC DEFENDER · CIVIL RIGHTS · JOURNALIST DISCOVERY
            </Text>
          </View>
          <Text style={styles.heroTitle}>Surveillance Evidence &amp; Subpoena Lookup</Text>
          <Text style={styles.heroSub}>
            Audit any intersection or arrest corridor for ALPR poles, speed/RTOR traps, FOIA-exempt retail lots, hidden police search logs, active court dockets, and ready-to-file discovery memos.
          </Text>
        </View>

        <View style={styles.searchCard}>
          <View style={styles.inputRow}>
            <TextInput
              style={styles.input}
              placeholder="Intersection, street address, or lat, lon (e.g. Broadway, San Diego, CA)"
              placeholderTextColor="#64748b"
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={handleSearch}
            />
            <TouchableOpacity style={styles.searchBtn} onPress={handleSearch} disabled={loading}>
              <Text style={styles.searchBtnText}>{loading ? 'Searching…' : 'Lookup →'}</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.radiusRow}>
            <Text style={styles.label}>Radius:</Text>
            {[400, 800, 1600, 3200].map(r => (
              <TouchableOpacity
                key={r}
                style={[styles.chip, radiusM === r && styles.chipActive]}
                onPress={() => {
                  setRadiusM(r);
                  if (activeCoords) runLookup(activeCoords.lat, activeCoords.lon, r, activeLabel);
                }}
              >
                <Text style={[styles.chipText, radiusM === r && styles.chipTextActive]}>
                  {r >= 1000 ? `${(r / 1609.34).toFixed(1)} mi` : `${r}m`}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.presetRow}>
            {PRESET_LOCATIONS.map(p => (
              <TouchableOpacity
                key={p.label}
                style={styles.presetChip}
                onPress={() => {
                  setQuery(p.q);
                  runLookup(p.lat, p.lon, radiusM, p.q);
                }}
              >
                <Text style={styles.presetText}>{p.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>⚠️ {error}</Text>
          </View>
        )}

        {loading && !data && (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color="#a855f7" />
            <Text style={styles.loadingText}>Cross-referencing cameras, portals, FOIAs &amp; lawsuits…</Text>
          </View>
        )}

        {data && (
          <View style={{ gap: 14 }}>
            <View style={styles.summaryBanner}>
              <View style={{ flex: 1, minWidth: 220 }}>
                <Text style={styles.bannerTitle}>{activeLabel || `${data.lat.toFixed(5)}, ${data.lon.toFixed(5)}`}</Text>
                <Text style={styles.bannerSub}>
                  {data.summary.total_cameras} cameras within {data.radius_m}m · Privacy-safe lookup (no search logged)
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <TouchableOpacity
                  style={[styles.memoBtn, showCaseFields && { borderColor: '#E8C97A', backgroundColor: '#E8C97A18' }]}
                  onPress={() => setShowCaseFields(v => !v)}
                >
                  <Text style={[styles.memoBtnText, showCaseFields && { color: '#E8C97A' }]}>
                    {showCaseFields ? '▲ Hide Case Info' : '📁 Case / Citation #'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.memoBtn, { backgroundColor: '#1d4ed8', borderColor: '#3b82f6' }]}
                  onPress={() => {
                    if (!memoPayload) return;
                    openPrintableCaseExhibit(memoPayload);
                    try {
                      track('case_exhibit_printed', { radius_m: data.radius_m, cameras: data.summary.total_cameras });
                    } catch {}
                  }}
                >
                  <Text style={styles.memoBtnText}>🖨️ Print / PDF Exhibit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.memoBtn, { backgroundColor: '#4c1d95', borderColor: '#8b5cf6' }]}
                  onPress={() => setShowMemo(v => !v)}
                >
                  <Text style={styles.memoBtnText}>
                    {showMemo ? '▲ Hide Brady/Subpoena Memo' : '⚖️ Draft Discovery Memo'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.memoBtn}
                  onPress={() => downloadTextFile(`discovery-memo-${data.lat.toFixed(4)}-${data.lon.toFixed(4)}.txt`, memoText)}
                >
                  <Text style={styles.memoBtnText}>⬇ Download .txt</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.memoBtn, { backgroundColor: '#064e3b', borderColor: '#10b981' }]}
                  onPress={() => {
                    setShowVaultForm(v => !v);
                    setVaultMsg(null);
                  }}
                >
                  <Text style={styles.memoBtnText}>
                    {showVaultForm ? '▲ Hide Vault Upload' : '📂 Submit FOIA / Outcome'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {showVaultForm && (
              <View style={[styles.memoBox, { borderColor: '#10b98155' }]}>
                <Text style={[styles.sectionTitle, { color: '#4ade80' }]}>
                  CONTRIBUTE REDACTED FOIA, CALIBRATION LOG OR TICKET OUTCOME
                </Text>
                <Text style={styles.cardSub}>
                  Emails, phone numbers, and SSN-format strings are scrubbed automatically before saving. Never paste unredacted license plates or private client details.
                </Text>
                <View style={styles.radiusRow}>
                  {(
                    [
                      ['foia_response', '📂 FOIA Release'],
                      ['calibration_log', '📐 Calibration Log'],
                      ['ticket_dismissed', '⚖️ Ticket Dismissed'],
                      ['signage_audit', '🚧 Signage Audit'],
                    ] as const
                  ).map(([rt, lbl]) => (
                    <TouchableOpacity
                      key={rt}
                      style={[styles.chip, vaultType === rt && styles.chipActive]}
                      onPress={() => setVaultType(rt)}
                    >
                      <Text style={[styles.chipText, vaultType === rt && styles.chipTextActive]}>{lbl}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TextInput
                  style={styles.input}
                  placeholder="Short title (e.g. City calibration log missing 2026 Q3)"
                  placeholderTextColor="#64748b"
                  value={vaultTitle}
                  onChangeText={setVaultTitle}
                />
                <TextInput
                  style={[styles.input, { minHeight: 68 }]}
                  multiline
                  placeholder="Verified findings / outcome summary (e.g. Judge dismissed under AB 645 missing 30-day signage notice)"
                  placeholderTextColor="#64748b"
                  value={vaultSummary}
                  onChangeText={setVaultSummary}
                />
                <TextInput
                  style={styles.input}
                  placeholder="Optional public document link (https://muckrock.com/... or city PDF URL)"
                  placeholderTextColor="#64748b"
                  value={vaultUrl}
                  onChangeText={setVaultUrl}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <TouchableOpacity
                    style={[styles.searchBtn, { backgroundColor: '#15803d', opacity: vaultBusy ? 0.6 : 1 }]}
                    disabled={vaultBusy}
                    onPress={async () => {
                      if (!vaultTitle.trim() || !vaultSummary.trim()) {
                        setVaultMsg('Please enter both a short title and summary.');
                        return;
                      }
                      setVaultBusy(true);
                      setVaultMsg(null);
                      try {
                        const primary = data.agencies[0];
                        const res = await submitEvidenceRecord({
                          agency_slug: primary?.slug,
                          state: primary?.state || data.cameras[0]?.state || undefined,
                          city: primary?.city || data.cameras[0]?.city || undefined,
                          lat: data.lat,
                          lon: data.lon,
                          record_type: vaultType,
                          title: vaultTitle.trim(),
                          outcome_summary: vaultSummary.trim(),
                          source_url: vaultUrl.trim() || undefined,
                        });
                        setData(prev =>
                          prev
                            ? {
                                ...prev,
                                evidence_submissions: [res.submission, ...(prev.evidence_submissions || [])],
                                summary: {
                                  ...prev.summary,
                                  evidence_submissions_count: (prev.summary.evidence_submissions_count || 0) + 1,
                                },
                              }
                            : prev,
                        );
                        setVaultTitle('');
                        setVaultSummary('');
                        setVaultUrl('');
                        setVaultMsg(res.message);
                        try {
                          track('evidence_vault_submitted', { record_type: vaultType });
                        } catch {}
                      } catch (err: any) {
                        setVaultMsg(err?.message || 'Unable to save record right now.');
                      } finally {
                        setVaultBusy(false);
                      }
                    }}
                  >
                    <Text style={styles.searchBtnText}>{vaultBusy ? 'Saving…' : 'Save to Evidence Vault'}</Text>
                  </TouchableOpacity>
                  {vaultMsg && <Text style={[styles.cardSub, { color: '#4ade80' }]}>{vaultMsg}</Text>}
                </View>
              </View>
            )}

            {showCaseFields && (
              <View style={styles.memoBox}>
                <Text style={styles.sectionTitle}>OPTIONAL CASE METADATA (ADDED TO PDF EXHIBIT &amp; .TXT MEMO)</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <TextInput
                    style={[styles.input, { minWidth: 180, flex: 1 }]}
                    placeholder="Case or Citation # (e.g. CR-2026-0412)"
                    placeholderTextColor="#64748b"
                    value={caseNumber}
                    onChangeText={setCaseNumber}
                  />
                  <TextInput
                    style={[styles.input, { minWidth: 180, flex: 1 }]}
                    placeholder="Incident Date / Time (e.g. Nov 12, 2026 14:20)"
                    placeholderTextColor="#64748b"
                    value={incidentDate}
                    onChangeText={setIncidentDate}
                  />
                  <TextInput
                    style={[styles.input, { minWidth: 160, flex: 1 }]}
                    placeholder="Client / Matter ID (optional)"
                    placeholderTextColor="#64748b"
                    value={clientMatter}
                    onChangeText={setClientMatter}
                  />
                </View>
              </View>
            )}

            {showMemo && (
              <View style={styles.memoBox}>
                <View style={styles.memoBoxHead}>
                  <Text style={styles.sectionTitle}>SUBPOENA / BRADY DISCOVERY MEMO</Text>
                  <TouchableOpacity
                    style={[styles.memoBtn, { backgroundColor: '#2563eb', borderColor: '#3b82f6' }]}
                    onPress={() => {
                      if (typeof navigator !== 'undefined' && navigator.clipboard) {
                        navigator.clipboard.writeText(memoText);
                        setCopiedMemo(true);
                        setTimeout(() => setCopiedMemo(false), 2000);
                      }
                    }}
                  >
                    <Text style={styles.memoBtnText}>{copiedMemo ? '✓ Copied' : '📋 Copy Memo'}</Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.monoText}>{memoText}</Text>
              </View>
            )}

            <View style={styles.kpiGrid}>
              <View style={styles.kpiCard}>
                <Text style={styles.kpiValue}>{data.summary.total_cameras}</Text>
                <Text style={styles.kpiLabel}>Cameras ({data.summary.alpr_count} ALPR · {data.summary.speed_count} Spd · {data.summary.red_light_count} RLC)</Text>
              </View>
              <View style={[styles.kpiCard, data.summary.private_foia_exempt_count > 0 && { borderColor: '#f59e0b66' }]}>
                <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>{data.summary.private_foia_exempt_count}</Text>
                <Text style={styles.kpiLabel}>FOIA-Exempt Retail / Private Poles</Text>
              </View>
              <View style={[styles.kpiCard, data.summary.unaudited_portals_count > 0 && { borderColor: '#ef444466' }]}>
                <Text style={[styles.kpiValue, { color: '#f87171' }]}>{data.summary.unaudited_portals_count}</Text>
                <Text style={styles.kpiLabel}>Portals Hiding Search Logs</Text>
              </View>
              <View style={styles.kpiCard}>
                <Text style={[styles.kpiValue, { color: '#93c5fd' }]}>
                  {data.summary.lawsuits_count} / {data.summary.foia_releases_count}
                </Text>
                <Text style={styles.kpiLabel}>Court Dockets / MuckRock FOIAs</Text>
              </View>
            </View>

            <ProMonitorForm
              requestKind="corridor_alert"
              targetLabel={activeLabel || `${data.lat.toFixed(5)}, ${data.lon.toFixed(5)}`}
              lat={data.lat}
              lon={data.lon}
              radiusM={data.radius_m}
              incidentDate={incidentDate.trim() || undefined}
            />

            {data.agencies.length > 0 && (
              <View style={{ gap: 8 }}>
                <Text style={styles.sectionTitle}>LINKED TRANSPARENCY PORTALS &amp; COMPLIANCE</Text>
                {data.agencies.map(a => (
                  <View key={a.slug} style={styles.card}>
                    <View style={styles.cardHead}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>{a.agency_name} ({a.state})</Text>
                        <Text style={styles.cardSub}>
                          Retention: {a.data_retention ? `${a.data_retention} days` : 'Undisclosed'} · Search Audit: {a.public_search_audit ? 'Published ✓' : 'HIDDEN'} · Shared Partners: {a.organization_count ?? 'Unknown'}
                        </Text>
                      </View>
                      {(a.sb34_out_of_state_count || 0) > 0 && (
                        <View style={styles.flagBadge}>
                          <Text style={styles.flagBadgeText}>🚨 {a.sb34_out_of_state_count} OUT-OF-STATE SHARES</Text>
                        </View>
                      )}
                    </View>
                    <TouchableOpacity onPress={() => navigate(`/portals?agency=${encodeURIComponent(a.slug)}`)}>
                      <Text style={styles.linkText}>Open Full Agency Dossier →</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {data.evidence_submissions && data.evidence_submissions.length > 0 && (
              <View style={{ gap: 8 }}>
                <Text style={[styles.sectionTitle, { color: '#4ade80' }]}>
                  COMMUNITY FOIA, CALIBRATION &amp; DISMISSAL VAULT ({data.evidence_submissions.length})
                </Text>
                {data.evidence_submissions.map(sub => (
                  <View key={sub.id} style={[styles.card, { borderColor: '#10b98155' }]}>
                    <View style={styles.cardHead}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.cardTitle, { color: '#86efac' }]}>
                          [{sub.record_type.replace(/_/g, ' ').toUpperCase()}] {sub.title}
                        </Text>
                        <Text style={styles.cardSub}>
                          {[sub.city, sub.state].filter(Boolean).join(', ')}
                          {sub.created_at ? ` · ${String(sub.created_at).slice(0, 10)}` : ''}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.cardSub}>{sub.outcome_summary}</Text>
                    {sub.source_url && (
                      <TouchableOpacity onPress={() => Linking.openURL(sub.source_url!)}>
                        <Text style={styles.linkText}>View Linked Record ↗</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
              </View>
            )}

            {(data.court_cases.length > 0 || data.incidents.length > 0 || data.foia_requests.length > 0) && (
              <View style={{ gap: 8 }}>
                <Text style={styles.sectionTitle}>COURTLISTENER DOCKETS, MISUSE &amp; MUCKROCK FOIAs</Text>
                {data.court_cases.map(cc => (
                  <TouchableOpacity key={cc.case_key} style={styles.card} onPress={() => Linking.openURL(cc.case_url)}>
                    <Text style={[styles.cardTitle, { color: '#fca5a5' }]}>⚖️ {cc.case_name} ↗</Text>
                    <Text style={styles.cardSub}>{cc.court} · {cc.date_filed || cc.docket_number}</Text>
                  </TouchableOpacity>
                ))}
                {data.incidents.map(inc => (
                  <TouchableOpacity key={inc.incident_key} style={styles.card} onPress={() => Linking.openURL(inc.source_url)}>
                    <Text style={[styles.cardTitle, { color: '#fbbf24' }]}>⚠️ {inc.headline} ↗</Text>
                    <Text style={styles.cardSub}>{inc.incident_date} · {inc.summary}</Text>
                  </TouchableOpacity>
                ))}
                {data.foia_requests.map(f => (
                  <TouchableOpacity key={f.request_id} style={styles.card} onPress={() => Linking.openURL(f.foia_url)}>
                    <Text style={[styles.cardTitle, { color: '#93c5fd' }]}>📂 [{f.status}] {f.title} ↗</Text>
                    <Text style={styles.cardSub}>{f.agency_name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <View style={{ gap: 8 }}>
              <Text style={styles.sectionTitle}>MAPPED CAMERAS WITHIN {data.radius_m}M ({data.cameras.length})</Text>
              {data.cameras.slice(0, 35).map(c => (
                <View key={c.id} style={styles.card}>
                  <View style={styles.cardHead}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cardTitle}>
                        {c.camera_category === 'speed' ? '⚡ ' : c.camera_category === 'red_light' ? '🚦 ' : '🔴 '}
                        {c.operator || 'Unknown Operator'}
                      </Text>
                      <Text style={styles.cardSub}>
                        {Math.round(c.distance_m)}m ({Math.round(c.distance_m * 3.28084)} ft) away
                        {c.lat != null && c.lon != null ? ` · (${Number(c.lat).toFixed(5)}, ${Number(c.lon).toFixed(5)})` : ''}
                        {c.enforcement_rule ? ` · ${c.enforcement_rule}` : ''}
                      </Text>
                    </View>
                    {c.is_private_foia_exempt && (
                      <View style={[styles.flagBadge, { backgroundColor: '#78350f', borderColor: '#f59e0b' }]}>
                        <Text style={[styles.flagBadgeText, { color: '#fde68a' }]}>FOIA-EXEMPT PRIVATE</Text>
                      </View>
                    )}
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0b1a' },
  scroll: { flex: 1 },
  content: { maxWidth: 940, width: '100%' as any, alignSelf: 'center', padding: 16, paddingBottom: 60 },
  hero: { marginBottom: 16 },
  statusPill: {
    alignSelf: 'flex-start', backgroundColor: '#1e1b4b', borderColor: '#6366f155', borderWidth: 1,
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 8,
  },
  statusPillText: { color: '#c7d2fe', fontSize: 10.5, fontWeight: '800', letterSpacing: 0.6 },
  heroTitle: { color: '#ffffff', fontSize: 24, fontWeight: '800', marginBottom: 6 },
  heroSub: { color: '#94a3b8', fontSize: 13.5, lineHeight: 20 },
  searchCard: {
    backgroundColor: '#13142a', borderRadius: 14, borderWidth: 1, borderColor: '#2a2b4d',
    padding: 14, marginBottom: 16, gap: 10,
  },
  inputRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  input: {
    flex: 1, minWidth: 220, backgroundColor: '#0b0b1a', borderWidth: 1, borderColor: '#334155',
    borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, color: '#f8fafc', fontSize: 13,
    outlineStyle: 'none',
  } as any,
  searchBtn: {
    backgroundColor: '#6d28d9', borderRadius: 9, paddingHorizontal: 16, paddingVertical: 10,
    justifyContent: 'center', alignItems: 'center',
  },
  searchBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  radiusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  label: { color: '#94a3b8', fontSize: 11.5, fontWeight: '700' },
  chip: {
    backgroundColor: '#0b0b1a', borderWidth: 1, borderColor: '#334155',
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4,
  },
  chipActive: { backgroundColor: '#4c1d95', borderColor: '#8b5cf6' },
  chipText: { color: '#94a3b8', fontSize: 11.5, fontWeight: '600' },
  chipTextActive: { color: '#ffffff' },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: {
    backgroundColor: '#1a1c38', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5,
    borderWidth: 1, borderColor: '#2e325c',
  },
  presetText: { color: '#cbd5e1', fontSize: 11, fontWeight: '600' },
  errorBox: { backgroundColor: '#450a0a', borderColor: '#ef4444', borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 12 },
  errorText: { color: '#fca5a5', fontSize: 12.5 },
  loadingBox: { padding: 36, alignItems: 'center', gap: 10 },
  loadingText: { color: '#94a3b8', fontSize: 13 },
  summaryBanner: {
    backgroundColor: '#151733', borderRadius: 12, borderWidth: 1, borderColor: '#312e81',
    padding: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
  },
  bannerTitle: { color: '#fff', fontSize: 15.5, fontWeight: '800' },
  bannerSub: { color: '#a5b4fc', fontSize: 12, marginTop: 2 },
  memoBtn: {
    backgroundColor: '#1e293b', borderWidth: 1, borderColor: '#475569', borderRadius: 8,
    paddingHorizontal: 11, paddingVertical: 7,
  },
  memoBtnText: { color: '#f8fafc', fontSize: 12, fontWeight: '700' },
  memoBox: {
    backgroundColor: '#0b0c1c', borderRadius: 12, borderWidth: 1, borderColor: '#6366f188', padding: 14, gap: 8,
  },
  memoBoxHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  monoText: {
    color: '#e2e8f0', fontSize: 11.5, lineHeight: 17,
    fontFamily: Platform.OS === 'web' ? 'monospace' : undefined,
  },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpiCard: {
    flex: 1, minWidth: 175, backgroundColor: '#13142a', borderRadius: 12,
    borderWidth: 1, borderColor: '#262848', padding: 12,
  },
  kpiValue: { color: '#f8fafc', fontSize: 22, fontWeight: '900' },
  kpiLabel: { color: '#94a3b8', fontSize: 11, marginTop: 3 },
  sectionTitle: { color: '#94a3b8', fontSize: 11, fontWeight: '800', letterSpacing: 0.9 },
  card: {
    backgroundColor: '#13142a', borderRadius: 12, borderWidth: 1, borderColor: '#262848', padding: 13, gap: 5,
  },
  cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' },
  cardTitle: { color: '#f8fafc', fontSize: 13.5, fontWeight: '700' },
  cardSub: { color: '#94a3b8', fontSize: 11.5, marginTop: 2, lineHeight: 16 },
  flagBadge: {
    backgroundColor: '#7f1d1d', borderColor: '#ef4444', borderWidth: 1,
    borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3,
  },
  flagBadgeText: { color: '#fecaca', fontSize: 10, fontWeight: '800' },
  linkText: { color: '#60a5fa', fontSize: 12, fontWeight: '700', marginTop: 2 },
});
