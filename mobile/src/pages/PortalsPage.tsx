import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Linking,
  ActivityIndicator,
  Modal,
  Platform,
} from 'react-native';
import { track } from '@vercel/analytics';
import {
  fetchAgencies,
  fetchAgencyDetail,
  fetchCivicFeed,
  fetchEnforcementFeed,
  fetchComplianceFeed,
  fetchRetailFeed,
  fetchPortalChanges,
  AgencyPortalSummaryItem,
  AgencyPortalDetail,
  AgencyDirectorySummary,
  AgencyStateCount,
  AgencySortKey,
  AgencyAuditFilter,
  CivicFeedResponse,
  EnforcementFeedResponse,
  EnforcementProgramRecord,
  ComplianceFeedResponse,
  RetailFeedResponse,
  PortalChangesResponse,
} from '../services/api';
import { PageHeader } from '../components/PageHeader';
import { ProMonitorForm } from '../components/ProMonitorForm';
import { classifySharingPartners } from '../utils/networkIntelligence';
import {
  STATE_RECORDS_LAWS,
  buildTicketContestPacket,
  buildComplianceNoticeText,
  buildRetailOptOutText,
  downloadTextFile,
} from '../utils/defensePackets';

interface Props {
  navigate: (path: string) => void;
  navSearch?: string;
}

const SORT_OPTIONS: { key: AgencySortKey; label: string }[] = [
  { key: 'retention', label: '⏱️ Longest Retention' },
  { key: 'sharing', label: '🔗 Most Outside Agencies' },
  { key: 'vehicles', label: '📸 Most 30d Captures' },
  { key: 'cameras', label: '📡 Largest Fleet' },
  { key: 'searches', label: '🔎 Most 30d Searches' },
  { key: 'unaudited', label: '🙈 Hiding Logs First' },
];

const AUDIT_OPTIONS: { key: AgencyAuditFilter; label: string }[] = [
  { key: 'all', label: 'All Portals' },
  { key: 'unaudited', label: 'Hiding Search Logs' },
  { key: 'audited', label: 'Public Audit Published' },
];

function formatCompact(n?: number | null): string {
  if (n === null || n === undefined) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 100_000) return `${Math.round(n / 1_000)}K`;
  return n.toLocaleString();
}

const LEGACY_REMOVED = true; // uses shared STATE_RECORDS_LAWS from defensePackets.ts

function buildEnforcementFoiaText(prog: EnforcementProgramRecord): string {
  const law = STATE_RECORDS_LAWS[prog.state] || `${prog.state} state public records law`;
  const lines = [
    `To: Public Records Officer / Custodian of Records, ${prog.agency_name}`,
    `Subject: Public Records Request — Automated Traffic Enforcement Calibration, Timing & Data Purge Logs (${prog.city})`,
    ``,
    `Pursuant to ${law}, I hereby request electronic copies of the following records covering ${prog.agency_name}'s automated enforcement program (${prog.vendor}):`,
    ``,
    `1. All radar, LiDAR, loop sensor, and optical calibration/accuracy certification logs from the past 12 months.`,
    `2. The complete vendor service contract, monthly fee invoices, and revenue/expenditure accounting showing disbursements to ${prog.vendor} and allocations to street-calming funds.`,
  ];
  if (prog.rtor_enforcement || prog.camera_type !== 'speed') {
    lines.push(
      `3. Signal yellow-change and all-red clearance interval timing logs, plus engineering justification studies for any Right-Turn-on-Red enforced intersections.`,
    );
  }
  if (prog.statute?.includes('AB 645') || prog.state === 'CA') {
    lines.push(
      `4. Audit logs and vendor attestation confirming automatic deletion of non-violation rear-plate captures within 5 business days as required by Cal. Veh. Code § 22425 (AB 645), plus the latest annual equity & collision impact report.`,
    );
  } else {
    lines.push(
      `4. Data retention schedules, outside agency data-sharing restrictions, and annual safety/collision impact evaluations.`,
    );
  }
  lines.push(
    ``,
    `Please deliver responsive records electronically in native format (PDF/CSV). Thank you.`,
  );
  return lines.join('\n');
}

function buildFoiaRequestText(detail: AgencyPortalDetail): string {
  const law = STATE_RECORDS_LAWS[detail.state] || `${detail.state} state public records law`;
  const bullets: string[] = [
    `1. All active contracts, purchase orders, invoices, and addenda with Flock Group Inc. (Flock Safety) or any other ALPR vendor, including total annual cost and renewal/termination dates.`,
    `2. All written ALPR usage, retention (${detail.data_retention ? `currently listed at ${detail.data_retention} days` : 'retention schedule'}), and auto-purge policies currently in force.`,
    `3. ${(detail.organization_count || 0) > 0 ? `Complete list of all ${detail.organization_count} outside law enforcement agencies or entities granted lookup access to ${detail.agency_name} ALPR data, plus executed inter-agency data-sharing MOUs.` : `All inter-agency data-sharing agreements, hotlist-sharing MOUs, and federal/out-of-state access logs.`}`,
  ];
  if (detail.public_search_audit === false) {
    bullets.push(
      `4. Electronic ALPR search audit logs (in CSV/XLSX format with personally identifying officer details redacted as required) showing external agency lookups, case/reason codes, and query volume — noting your public transparency portal currently omits public search audits.`
    );
  } else {
    bullets.push(
      `4. Cumulative 12-month ALPR query audit summary including out-of-state and federal agency search counts.`
    );
  }

  return [
    `To: Public Records Officer / Custodian of Records, ${detail.agency_name}`,
    `Subject: Public Records Request — Automated License Plate Reader (ALPR) Contracts, Sharing & Audit Logs`,
    ``,
    `Pursuant to ${law}, I hereby request electronic copies of the following public records maintained by ${detail.agency_name}:`,
    ``,
    ...bullets,
    ``,
    `Please provide responsive records electronically in native format (PDF/CSV) to avoid unnecessary copying fees. If any portion is withheld, please cite the specific statutory exemption and release all reasonably segregable non-exempt portions.`,
    ``,
    `Thank you for your prompt attention within the statutory response period.`,
  ].join('\n');
}

const CIVIC_STATES = ['CA', 'WA', 'OR', 'CO', 'TX', 'IL', 'DC', 'MD', 'KS', 'MI', 'FL', 'NY', 'OH', 'UT', 'VA'];

function StateDropdown({
  value,
  onChange,
  options,
  allLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  options: { value: string; label: string }[];
  allLabel: string;
}) {
  if (Platform.OS === 'web') {
    return React.createElement(
      'select',
      {
        value,
        onChange: (e: any) => onChange(e.target.value),
        'aria-label': 'Filter by state',
        style: {
          backgroundColor: '#0b0b1a',
          border: '1px solid #2e2e57',
          borderRadius: 8,
          padding: '8px 10px',
          color: '#f8fafc',
          fontSize: 13,
          fontWeight: 600,
          cursor: 'pointer',
          minWidth: 150,
          outline: 'none',
        },
      },
      React.createElement('option', { value: '' }, allLabel),
      options.map(opt =>
        React.createElement('option', { key: opt.value, value: opt.value }, opt.label)
      )
    );
  }
  return null;
}

type PortalsTabKey = 'portals' | 'changes' | 'enforcement' | 'compliance' | 'retail' | 'civic';

function readUrlParams(): {
  tab: PortalsTabKey;
  state: string;
  q: string;
  sort: AgencySortKey;
  audit: AgencyAuditFilter;
  agency: string;
} {
  if (typeof window === 'undefined') {
    return { tab: 'portals', state: '', q: '', sort: 'retention', audit: 'all', agency: '' };
  }
  const sp = new URLSearchParams(window.location.search);
  const validSorts: AgencySortKey[] = [
    'cameras',
    'retention',
    'sharing',
    'receiving',
    'vehicles',
    'searches',
    'unaudited',
  ];
  const validAudits: AgencyAuditFilter[] = ['all', 'unaudited', 'audited'];
  const rawSort = (sp.get('sort') || 'retention') as AgencySortKey;
  const rawAudit = (sp.get('audit') || 'all') as AgencyAuditFilter;
  const rawTab = sp.get('tab');
  const tab: PortalsTabKey =
    rawTab === 'civic'
      ? 'civic'
      : rawTab === 'changes'
        ? 'changes'
        : rawTab === 'enforcement'
          ? 'enforcement'
          : rawTab === 'compliance'
            ? 'compliance'
            : rawTab === 'retail'
              ? 'retail'
              : 'portals';
  return {
    tab,
    state: (sp.get('state') || '').toUpperCase().slice(0, 2),
    q: sp.get('q') || '',
    sort: validSorts.includes(rawSort) ? rawSort : 'retention',
    audit: validAudits.includes(rawAudit) ? rawAudit : 'all',
    agency: sp.get('agency') || '',
  };
}

export function PortalsPage({ navigate, navSearch }: Props) {
  const initial = useMemo(() => readUrlParams(), []);

  const [activeTab, setActiveTab] = useState<PortalsTabKey>(initial.tab);
  const [stateFilter, setStateFilter] = useState<string>(initial.state);
  const [searchText, setSearchText] = useState<string>(initial.q);
  const [debouncedQuery, setDebouncedQuery] = useState<string>(initial.q);
  const [sortBy, setSortBy] = useState<AgencySortKey>(initial.sort);
  const [auditFilter, setAuditFilter] = useState<AgencyAuditFilter>(initial.audit);

  const [agencies, setAgencies] = useState<AgencyPortalSummaryItem[]>([]);
  const [summary, setSummary] = useState<AgencyDirectorySummary | null>(null);
  const [statesList, setStatesList] = useState<AgencyStateCount[]>([]);
  const [totalMatching, setTotalMatching] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [civicFeed, setCivicFeed] = useState<CivicFeedResponse | null>(null);
  const [civicLoading, setCivicLoading] = useState<boolean>(false);
  const [civicError, setCivicError] = useState<string | null>(null);
  const [radarStatusFilter, setRadarStatusFilter] = useState<'all' | 'pending_vote' | 'terminated' | 'paused' | 'approved'>('all');

  const [enforcementFeed, setEnforcementFeed] = useState<EnforcementFeedResponse | null>(null);
  const [enforcementLoading, setEnforcementLoading] = useState<boolean>(false);
  const [enforcementError, setEnforcementError] = useState<string | null>(null);
  const [enfTypeFilter, setEnfTypeFilter] = useState<'all' | 'speed' | 'red_light'>('all');
  const [openEnfFoiaKey, setOpenEnfFoiaKey] = useState<string | null>(null);
  const [openEnfContestKey, setOpenEnfContestKey] = useState<string | null>(null);

  const [complianceFeed, setComplianceFeed] = useState<ComplianceFeedResponse | null>(null);
  const [complianceLoading, setComplianceLoading] = useState<boolean>(false);
  const [complianceError, setComplianceError] = useState<string | null>(null);
  const [openCompNoticeKey, setOpenCompNoticeKey] = useState<string | null>(null);

  const [retailFeed, setRetailFeed] = useState<RetailFeedResponse | null>(null);
  const [retailLoading, setRetailLoading] = useState<boolean>(false);
  const [retailError, setRetailError] = useState<string | null>(null);
  const [openRetailNoticeKey, setOpenRetailNoticeKey] = useState<string | null>(null);

  const [changesFeed, setChangesFeed] = useState<PortalChangesResponse | null>(null);
  const [changesLoading, setChangesLoading] = useState<boolean>(false);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [changeSeverityFilter, setChangeSeverityFilter] = useState<'all' | 'high' | 'medium'>('all');

  const [selectedSlug, setSelectedSlug] = useState<string>(initial.agency);
  const [detail, setDetail] = useState<AgencyPortalDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [partnerFilter, setPartnerFilter] = useState<string>('');
  const [partnerTab, setPartnerTab] = useState<'shared' | 'received'>('shared');
  const [showFoiaDraft, setShowFoiaDraft] = useState<boolean>(false);
  const [copiedShareKey, setCopiedShareKey] = useState<string | null>(null);

  const PAGE_SIZE = 75;

  const prevNavSearch = useRef(navSearch);

  // Sync tab/agency when top nav links change search params while already on /portals
  useEffect(() => {
    if (navSearch === prevNavSearch.current) return;
    prevNavSearch.current = navSearch;
    const parsed = readUrlParams();
    setActiveTab(parsed.tab);
    setSelectedSlug(parsed.agency);
  }, [navSearch]);

  // Debounce search text
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchText.trim()), 260);
    return () => clearTimeout(t);
  }, [searchText]);

  // Keep shareable URL synced cleanly on /portals
  useEffect(() => {
    if (typeof window === 'undefined' || window.location.pathname !== '/portals') return;
    const sp = new URLSearchParams();
    if (activeTab !== 'portals') sp.set('tab', activeTab);
    if (stateFilter) sp.set('state', stateFilter);
    if (debouncedQuery) sp.set('q', debouncedQuery);
    if (sortBy !== 'retention') sp.set('sort', sortBy);
    if (auditFilter !== 'all') sp.set('audit', auditFilter);
    if (selectedSlug) sp.set('agency', selectedSlug);
    const qs = sp.toString();
    const nextUrl = qs ? `/portals?${qs}` : '/portals';
    window.history.replaceState(null, '', nextUrl);
  }, [activeTab, stateFilter, debouncedQuery, sortBy, auditFilter, selectedSlug]);

  // Load civic legal actions & contract feed when Civic tab is open
  const loadCivic = useCallback(async () => {
    setCivicLoading(true);
    setCivicError(null);
    try {
      const res = await fetchCivicFeed({ state: stateFilter || undefined });
      setCivicFeed(res);
    } catch (e: any) {
      setCivicError(e?.message || 'Unable to load civic enforcement & contract records.');
    } finally {
      setCivicLoading(false);
    }
  }, [stateFilter]);

  useEffect(() => {
    if (activeTab === 'civic') {
      loadCivic();
    }
  }, [activeTab, loadCivic]);

  // Load speed & red-light enforcement feed when Enforcement tab is open
  const loadEnforcement = useCallback(async () => {
    setEnforcementLoading(true);
    setEnforcementError(null);
    try {
      const res = await fetchEnforcementFeed({
        state: stateFilter || undefined,
        cameraType: enfTypeFilter === 'all' ? undefined : enfTypeFilter,
      });
      setEnforcementFeed(res);
    } catch (e: any) {
      setEnforcementError(e?.message || 'Unable to load speed & red-light camera programs right now.');
    } finally {
      setEnforcementLoading(false);
    }
  }, [stateFilter, enfTypeFilter]);

  useEffect(() => {
    if (activeTab === 'enforcement') {
      loadEnforcement();
    }
  }, [activeTab, loadEnforcement]);

  const loadCompliance = useCallback(async () => {
    setComplianceLoading(true);
    setComplianceError(null);
    try {
      const res = await fetchComplianceFeed({ state: stateFilter || undefined });
      setComplianceFeed(res);
    } catch (e: any) {
      setComplianceError(e?.message || 'Unable to load compliance audit feed right now.');
    } finally {
      setComplianceLoading(false);
    }
  }, [stateFilter]);

  useEffect(() => {
    if (activeTab === 'compliance') {
      loadCompliance();
    }
  }, [activeTab, loadCompliance]);

  const loadRetail = useCallback(async () => {
    setRetailLoading(true);
    setRetailError(null);
    try {
      const res = await fetchRetailFeed({ state: stateFilter || undefined, limit: 35 });
      setRetailFeed(res);
    } catch (e: any) {
      setRetailError(e?.message || 'Unable to load retail & private ALPR scorecard right now.');
    } finally {
      setRetailLoading(false);
    }
  }, [stateFilter]);

  useEffect(() => {
    if (activeTab === 'retail') {
      loadRetail();
    }
  }, [activeTab, loadRetail]);

  const loadChanges = useCallback(async () => {
    setChangesLoading(true);
    setChangesError(null);
    try {
      const res = await fetchPortalChanges({
        state: stateFilter || undefined,
        severity: changeSeverityFilter === 'all' ? undefined : changeSeverityFilter,
        limit: 80,
      });
      setChangesFeed(res);
    } catch (e: any) {
      setChangesError(e?.message || 'Unable to load portal policy changes right now.');
    } finally {
      setChangesLoading(false);
    }
  }, [stateFilter, changeSeverityFilter]);

  useEffect(() => {
    if (activeTab === 'changes') {
      loadChanges();
    }
  }, [activeTab, loadChanges]);

  // Fetch initial/filtered directory
  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAgencies({
        state: stateFilter || undefined,
        q: debouncedQuery || undefined,
        sort: sortBy,
        audit: auditFilter,
        limit: PAGE_SIZE,
        offset: 0,
        includeStates: statesList.length === 0,
      });
      setAgencies(res.agencies || []);
      setTotalMatching(res.total ?? res.agencies?.length ?? 0);
      if (res.summary) setSummary(res.summary);
      if (res.states && res.states.length > 0) setStatesList(res.states);
    } catch (e: any) {
      setError(e?.message || 'Unable to load agency transparency portals right now.');
    } finally {
      setLoading(false);
    }
  }, [stateFilter, debouncedQuery, sortBy, auditFilter, statesList.length]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  const handleLoadMore = async () => {
    if (loadingMore || agencies.length >= totalMatching) return;
    setLoadingMore(true);
    try {
      const res = await fetchAgencies({
        state: stateFilter || undefined,
        q: debouncedQuery || undefined,
        sort: sortBy,
        audit: auditFilter,
        limit: PAGE_SIZE,
        offset: agencies.length,
      });
      setAgencies(prev => [...prev, ...(res.agencies || [])]);
    } catch {
      // Keep already loaded rows visible
    } finally {
      setLoadingMore(false);
    }
  };

  // Load agency dossier whenever selectedSlug is non-empty
  useEffect(() => {
    if (!selectedSlug) {
      setDetail(null);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setPartnerFilter('');
    setPartnerTab('shared');
    setShowFoiaDraft(false);
    fetchAgencyDetail(selectedSlug).then(d => {
      if (!active) return;
      setDetail(d);
      setDetailLoading(false);
      if (d) {
        try {
          track('portal_dossier_opened', { slug: d.slug, state: d.state });
        } catch {}
      }
    });
    return () => {
      active = false;
    };
  }, [selectedSlug]);

  const copyShareUrl = (key: string, customSlug?: string) => {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://fourthroute.org';
      let url = `${origin}/portals`;
      if (customSlug) {
        url = `${origin}/portals?agency=${encodeURIComponent(customSlug)}`;
      } else if (typeof window !== 'undefined') {
        url = `${origin}${window.location.pathname}${window.location.search}`;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        navigator.clipboard.writeText(url);
      }
      track('portal_share_copied', { scope: customSlug ? 'agency' : 'leaderboard', slug: customSlug || 'filtered' });
      setCopiedShareKey(key);
      setTimeout(() => setCopiedShareKey(prev => (prev === key ? null : prev)), 2200);
    } catch {}
  };

  const activePartnersList = useMemo(() => {
    if (!detail) return [];
    const raw =
      partnerTab === 'shared'
        ? detail.organizations_shared_with
        : detail.organizations_received_from;
    const clean = Array.isArray(raw) ? raw.filter(Boolean) : [];
    const q = partnerFilter.trim().toLowerCase();
    return q ? clean.filter(name => name.toLowerCase().includes(q)) : clean;
  }, [detail, partnerTab, partnerFilter]);

  return (
    <View style={styles.root}>
      <PageHeader
        activeRoute={activeTab === 'compliance' ? '/portals?tab=compliance' : '/portals'}
        navigate={navigate}
      />

      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        {/* Hero */}
        <View style={styles.hero}>
          <View style={styles.statusPill}>
            <Text style={styles.statusPillText}>
              📊 AGENCY ACCOUNTABILITY HUB · EYES ON FLOCK (CC BY-SA 4.0)
            </Text>
          </View>
          <Text style={styles.heroTitle}>Search Police &amp; Sheriff Transparency Portals</Text>
          <Text style={styles.heroSub}>
            Audit retention periods, 30-day capture volumes, external law enforcement sharing networks,
            verified lawsuits, council terminations, and municipal contract spend.
          </Text>
        </View>

        {/* Hub Mode Switcher */}
        <View style={styles.modeTabRow}>
          <TouchableOpacity
            style={[styles.modeTabBtn, activeTab === 'portals' && styles.modeTabBtnActive]}
            onPress={() => setActiveTab('portals')}
          >
            <Text style={[styles.modeTabText, activeTab === 'portals' && styles.modeTabTextActive]}>
              🔍 ALPR Portals
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeTabBtn, activeTab === 'changes' && styles.modeTabBtnActive]}
            onPress={() => {
              setActiveTab('changes');
              try {
                track('portal_changes_tab_opened');
              } catch {}
            }}
          >
            <Text style={[styles.modeTabText, activeTab === 'changes' && styles.modeTabTextActive]}>
              🕒 Portal Changes
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeTabBtn, activeTab === 'enforcement' && styles.modeTabBtnActive]}
            onPress={() => {
              setActiveTab('enforcement');
              try {
                track('enforcement_tab_opened');
              } catch {}
            }}
          >
            <Text style={[styles.modeTabText, activeTab === 'enforcement' && styles.modeTabTextActive]}>
              🚦 Speed &amp; Red-Light
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeTabBtn, activeTab === 'compliance' && styles.modeTabBtnActive]}
            onPress={() => {
              setActiveTab('compliance');
              try {
                track('compliance_tab_opened');
              } catch {}
            }}
          >
            <Text style={[styles.modeTabText, activeTab === 'compliance' && styles.modeTabTextActive]}>
              🚨 SB 34 &amp; Compliance
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeTabBtn, activeTab === 'retail' && styles.modeTabBtnActive]}
            onPress={() => {
              setActiveTab('retail');
              try {
                track('retail_tab_opened');
              } catch {}
            }}
          >
            <Text style={[styles.modeTabText, activeTab === 'retail' && styles.modeTabTextActive]}>
              🏪 Shadow Grid
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeTabBtn, activeTab === 'civic' && styles.modeTabBtnActive]}
            onPress={() => {
              setActiveTab('civic');
              try {
                track('civic_feed_opened');
              } catch {}
            }}
          >
            <Text style={[styles.modeTabText, activeTab === 'civic' && styles.modeTabTextActive]}>
              ⚖️ Legal &amp; Contracts
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ marginBottom: 14 }}>
          <ProMonitorForm
            requestKind="state_alert"
            targetSlug={stateFilter || 'ALL'}
            targetLabel={stateFilter ? `${stateFilter} Police & Sheriff Portals` : 'All Tracked U.S. Portals'}
            heading={
              stateFilter
                ? `🔔 Get Free ${stateFilter} Policy, Retention & SB 34 Change Alerts`
                : '🔔 Get Weekly Police Transparency & Council Radar Alerts'
            }
            subheading={
              stateFilter
                ? `Instant email digest when ${stateFilter} departments increase retention, hide search logs, or spike sharing partners — 1-click unsubscribe anytime.`
                : 'Free weekly digest for high/medium retention hikes, hidden search audits, and sharing spikes (filter by state below to narrow alerts, or join Pro Batch/API beta).'
            }
          />
        </View>

        {activeTab === 'changes' ? (
          <View style={{ gap: 14 }}>
            <View style={styles.controlsCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <View style={{ flex: 1, minWidth: 220 }}>
                  <Text style={[styles.controlLabel, { marginTop: 0 }]}>CHRONOLOGICAL PORTAL DIFF LOG</Text>
                  <Text style={styles.policyText}>
                    Automated snapshot comparisons across police transparency portals — catching silent portal removals, retention hikes, audit disables, and external sharing spikes.
                  </Text>
                </View>
                <StateDropdown
                  value={stateFilter}
                  onChange={setStateFilter}
                  allLabel="All States"
                  options={statesList.map(st => ({ value: st.state, label: `${st.state} (${st.count})` }))}
                />
              </View>
              <View style={[styles.auditRow, { marginTop: 10 }]}>
                {(
                  [
                    ['all', 'All Logged Changes'],
                    ['high', '🚨 High Severity'],
                    ['medium', '📈 Medium Alerts'],
                  ] as const
                ).map(([key, label]) => {
                  const active = changeSeverityFilter === key;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.auditPill, active && styles.auditPillActive]}
                      onPress={() => setChangeSeverityFilter(key)}
                    >
                      <Text style={[styles.auditPillText, active && styles.auditPillTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {changesFeed?.summary && (
              <View style={styles.kpiGrid}>
                <View style={styles.kpiCard}>
                  <Text style={styles.kpiValue}>{changesFeed.summary.total_changes}</Text>
                  <Text style={styles.kpiLabel}>Logged Diffs</Text>
                </View>
                <View style={[styles.kpiCard, { borderColor: '#ef444455' }]}>
                  <Text style={[styles.kpiValue, { color: '#f87171' }]}>{changesFeed.summary.high_severity}</Text>
                  <Text style={styles.kpiLabel}>High Severity</Text>
                </View>
                <View style={[styles.kpiCard, { borderColor: '#f59e0b55' }]}>
                  <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>{changesFeed.summary.offline_portals}</Text>
                  <Text style={styles.kpiLabel}>Offline / Pulled</Text>
                </View>
                <View style={[styles.kpiCard, { borderColor: '#3b82f655' }]}>
                  <Text style={[styles.kpiValue, { color: '#60a5fa' }]}>{changesFeed.summary.sharing_spikes}</Text>
                  <Text style={styles.kpiLabel}>Sharing Spikes</Text>
                </View>
                <View style={[styles.kpiCard, { borderColor: '#22c55e55' }]}>
                  <Text style={[styles.kpiValue, { color: '#4ade80' }]}>{changesFeed.summary.new_portals}</Text>
                  <Text style={styles.kpiLabel}>New Portals</Text>
                </View>
              </View>
            )}

            {changesLoading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="large" color="#38bdf8" />
                <Text style={styles.loadingText}>Loading chronological portal changes…</Text>
              </View>
            ) : changesError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>⚠️ {changesError}</Text>
                <TouchableOpacity style={styles.retryBtn} onPress={loadChanges}>
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : !changesFeed || changesFeed.changes.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>No portal diffs matched your filter</Text>
                <Text style={styles.emptySub}>Try switching back to All Logged Changes or All States.</Text>
              </View>
            ) : (
              <View style={styles.list}>
                {changesFeed.changes.map(diff => {
                  const isHigh = diff.severity === 'high';
                  const isMed = diff.severity === 'medium';
                  return (
                    <TouchableOpacity
                      key={diff.id}
                      style={[
                        styles.agencyCard,
                        isHigh && { borderColor: '#ef444466' },
                        isMed && { borderColor: '#f59e0b55' },
                      ]}
                      activeOpacity={0.85}
                      onPress={() => diff.slug && setSelectedSlug(diff.slug)}
                    >
                      <View style={styles.cardTopRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.agencyName}>
                            {diff.agency_name || diff.slug}
                            {diff.state ? ` (${diff.state})` : ''}
                          </Text>
                          <Text style={styles.agencyLoc}>
                            Snapshot {String(diff.snapshot_date).slice(0, 10)}
                            {diff.previous_snapshot_date ? ` vs ${String(diff.previous_snapshot_date).slice(0, 10)}` : ''}
                            {' · '}
                            {diff.change_type.replace(/_/g, ' ').toUpperCase()}
                          </Text>
                        </View>
                        <View
                          style={[
                            styles.auditBadge,
                            isHigh ? styles.auditBadgeWarn : styles.auditBadgeOk,
                            isHigh && { borderColor: '#ef4444', backgroundColor: '#7f1d1d44' },
                          ]}
                        >
                          <Text
                            style={[
                              styles.auditBadgeText,
                              { color: isHigh ? '#f87171' : isMed ? '#fbbf24' : '#38bdf8' },
                            ]}
                          >
                            {diff.severity.toUpperCase()}
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.policyText}>{diff.summary}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
          </View>
        ) : activeTab === 'enforcement' ? (
          <View style={{ gap: 14 }}>
            <View style={styles.controlsCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <Text style={[styles.controlLabel, { marginTop: 0 }]}>SPEED &amp; RED-LIGHT FILTER</Text>
                <StateDropdown
                  value={stateFilter}
                  onChange={setStateFilter}
                  allLabel="All Tracked States"
                  options={CIVIC_STATES.map(st => ({ value: st, label: st }))}
                />
              </View>
              <View style={[styles.auditRow, { marginTop: 10 }]}>
                {(
                  [
                    ['all', 'All Enforcement'],
                    ['speed', '⚡ Speed Cameras'],
                    ['red_light', '🚦 Red-Light & RTOR'],
                  ] as const
                ).map(([key, label]) => {
                  const active = enfTypeFilter === key;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.auditPill, active && styles.auditPillActive]}
                      onPress={() => setEnfTypeFilter(key)}
                    >
                      <Text style={[styles.auditPillText, active && styles.auditPillTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {enforcementLoading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="large" color="#fbbf24" />
                <Text style={styles.loadingText}>Loading speed &amp; red-light camera programs…</Text>
              </View>
            ) : enforcementError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>⚠️ {enforcementError}</Text>
                <TouchableOpacity style={styles.retryBtn} onPress={loadEnforcement}>
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : enforcementFeed ? (
              <>
                <View style={styles.kpiGrid}>
                  <View style={styles.kpiCard}>
                    <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>
                      {enforcementFeed.summary.speed_cameras_mapped.toLocaleString()}
                    </Text>
                    <Text style={styles.kpiLabel}>Mapped Speed Cameras</Text>
                  </View>
                  <View style={[styles.kpiCard, { borderColor: '#a855f755' }]}>
                    <Text style={[styles.kpiValue, { color: '#c084fc' }]}>
                      {enforcementFeed.summary.red_light_cameras_mapped.toLocaleString()}
                    </Text>
                    <Text style={styles.kpiLabel}>Red-Light / RTOR Cams</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={[styles.kpiValue, { color: '#4ade80' }]}>
                      {enforcementFeed.summary.live_programs_count}
                    </Text>
                    <Text style={styles.kpiLabel}>Live Municipal Programs</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{enforcementFeed.summary.hotspots_count}</Text>
                    <Text style={styles.kpiLabel}>Ticket Hotspots Tracked</Text>
                  </View>
                </View>

                <Text style={styles.civicSectionTitle}>MUNICIPAL SPEED, RED-LIGHT &amp; RTOR PROGRAMS</Text>
                {enforcementFeed.programs.map(prog => {
                  const isLive = prog.status === 'live';
                  const isFoiaOpen = openEnfFoiaKey === prog.program_key;
                  const foiaKey = `enf-foia-${prog.program_key}`;
                  return (
                    <View key={prog.program_key} style={styles.agencyCard}>
                      <View style={styles.cardTopRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.agencyName}>
                            {prog.city}, {prog.state} · {prog.vendor}
                          </Text>
                          <Text style={styles.agencyLoc}>
                            {prog.agency_name}
                            {prog.camera_count ? ` · ${prog.camera_count} locations` : ''}
                            {prog.statute ? ` · ${prog.statute}` : ''}
                          </Text>
                        </View>
                        <View style={[styles.auditBadge, isLive ? styles.auditBadgeOk : styles.auditBadgeWarn]}>
                          <Text style={[styles.auditBadgeText, { color: isLive ? '#4ade80' : '#fbbf24' }]}>
                            {prog.live_date === '2026-12-07' ? 'LIVE DEC 7' : prog.status.toUpperCase()}
                          </Text>
                        </View>
                      </View>

                      <Text style={styles.policyText}>{prog.summary}</Text>

                      <View style={[styles.detailGrid, { marginTop: 10 }]}>
                        {prog.trigger_threshold && (
                          <View style={styles.detailMetric}>
                            <Text style={styles.detailMetricLabel}>Trigger Rule</Text>
                            <Text style={[styles.detailMetricVal, { fontSize: 12.5 }]}>{prog.trigger_threshold}</Text>
                          </View>
                        )}
                        {prog.fine_structure && (
                          <View style={styles.detailMetric}>
                            <Text style={styles.detailMetricLabel}>Fine / Points</Text>
                            <Text style={[styles.detailMetricVal, { fontSize: 12.5 }]}>{prog.fine_structure}</Text>
                          </View>
                        )}
                        {(prog.contract_value_usd || prog.annual_cost_usd || prog.projected_gross_revenue_usd) && (
                          <View style={styles.detailMetric}>
                            <Text style={styles.detailMetricLabel}>Vendor Spend / Revenue</Text>
                            <Text style={[styles.detailMetricVal, { fontSize: 12.5 }]}>
                              {prog.contract_value_usd ? `$${prog.contract_value_usd.toLocaleString()} contract` : ''}
                              {prog.annual_cost_usd ? `~$${prog.annual_cost_usd.toLocaleString()}/yr ops` : ''}
                              {prog.projected_gross_revenue_usd ? ` · ~$${prog.projected_gross_revenue_usd.toLocaleString()}/yr proj. gross` : ''}
                            </Text>
                          </View>
                        )}
                      </View>

                      {prog.retention_rule && (
                        <View style={[styles.policyBox, { marginTop: 8 }]}>
                          <Text style={styles.sectionMiniTitle}>DATA RETENTION &amp; PRIVACY GUARDRAIL</Text>
                          <Text style={styles.policyText}>{prog.retention_rule}</Text>
                        </View>
                      )}

                      {prog.rtor_enforcement && prog.rtor_notes && (
                        <View style={[styles.policyBox, { marginTop: 8, borderColor: '#a855f755' }]}>
                          <Text style={[styles.sectionMiniTitle, { color: '#c084fc' }]}>🚦 RIGHT-TURN-ON-RED (RTOR) WARNING</Text>
                          <Text style={styles.policyText}>{prog.rtor_notes}</Text>
                        </View>
                      )}

                      <View style={styles.civicCardActions}>
                        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                          <TouchableOpacity
                            style={styles.civicActionLink}
                            onPress={() => setOpenEnfFoiaKey(isFoiaOpen ? null : prog.program_key)}
                          >
                            <Text style={styles.civicActionLinkText}>
                              {isFoiaOpen ? '▲ Hide Calibration FOIA' : '📝 Calibration & Purge FOIA'}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={[styles.civicActionLink, { backgroundColor: '#7c2d12', borderColor: '#ea580c' }]}
                            onPress={() => setOpenEnfContestKey(openEnfContestKey === prog.program_key ? null : prog.program_key)}
                          >
                            <Text style={[styles.civicActionLinkText, { color: '#fed7aa' }]}>
                              {openEnfContestKey === prog.program_key ? '▲ Hide Contest Packet' : '⚖️ Ticket Contest Packet'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
                          {prog.calibration_url && (
                            <TouchableOpacity onPress={() => Linking.openURL(prog.calibration_url!)}>
                              <Text style={[styles.sourceCiteText, { color: '#4ade80' }]}>Calibration Reports ↗</Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity onPress={() => Linking.openURL(prog.program_url)}>
                            <Text style={styles.sourceCiteText}>City Program ↗</Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      {openEnfContestKey === prog.program_key && (() => {
                        const pkt = buildTicketContestPacket({
                          city: prog.city,
                          state: prog.state,
                          agencyName: prog.agency_name,
                          vendor: prog.vendor,
                          statute: prog.statute,
                          cameraCategory: prog.camera_type === 'red_light' ? 'red_light' : 'speed',
                          enforcementRule: prog.trigger_threshold,
                          fineRange: prog.fine_structure,
                          calibrationUrl: prog.calibration_url,
                          rtorEnforcement: prog.rtor_enforcement,
                        });
                        const ck = `contest-${prog.program_key}`;
                        return (
                          <View style={[styles.policyBox, { marginTop: 10, borderColor: '#ea580c88' }]}>
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                              <Text style={[styles.sectionMiniTitle, { color: '#fdba74', marginBottom: 0 }]}>
                                1-TAP TICKET CONTEST &amp; DISCOVERY PACKET ({prog.city})
                              </Text>
                              <View style={{ flexDirection: 'row', gap: 8 }}>
                                <TouchableOpacity
                                  style={[styles.civicActionLink, { backgroundColor: '#9a3412' }]}
                                  onPress={() => {
                                    if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                      navigator.clipboard.writeText(pkt);
                                      setCopiedShareKey(ck);
                                      setTimeout(() => setCopiedShareKey(prev => (prev === ck ? null : prev)), 2200);
                                    }
                                  }}
                                >
                                  <Text style={[styles.civicActionLinkText, { color: '#fff' }]}>
                                    {copiedShareKey === ck ? '✓ Copied Packet' : '📋 Copy Packet'}
                                  </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={[styles.civicActionLink, { backgroundColor: '#1e293b' }]}
                                  onPress={() => downloadTextFile(`contest-packet-${prog.program_key}.txt`, pkt)}
                                >
                                  <Text style={styles.civicActionLinkText}>⬇ Download .txt</Text>
                                </TouchableOpacity>
                              </View>
                            </View>
                            <Text style={[styles.policyText, { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 11.5 }]}>
                              {pkt}
                            </Text>
                          </View>
                        );
                      })()}

                      {isFoiaOpen && (
                        <View style={[styles.policyBox, { marginTop: 10, borderColor: '#fbbf2466' }]}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <Text style={[styles.sectionMiniTitle, { color: '#fbbf24', marginBottom: 0 }]}>
                              TICKET AUDIT &amp; STATUTORY PURGE REQUEST ({prog.state})
                            </Text>
                            <TouchableOpacity
                              style={[styles.civicActionLink, { backgroundColor: '#b45309' }]}
                              onPress={() => {
                                if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                  navigator.clipboard.writeText(buildEnforcementFoiaText(prog));
                                  setCopiedShareKey(foiaKey);
                                  setTimeout(() => setCopiedShareKey(prev => (prev === foiaKey ? null : prev)), 2200);
                                }
                              }}
                            >
                              <Text style={[styles.civicActionLinkText, { color: '#fff' }]}>
                                {copiedShareKey === foiaKey ? '✓ Copied Letter' : '📋 Copy Request'}
                              </Text>
                            </TouchableOpacity>
                          </View>
                          <Text style={[styles.policyText, { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 11.5 }]}>
                            {buildEnforcementFoiaText(prog)}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })}

                {enforcementFeed.hotspots.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>HIGH-VOLUME CITATION &amp; RTOR INTERSECTIONS</Text>
                    {enforcementFeed.hotspots.map(hs => (
                      <View key={hs.hotspot_key} style={styles.agencyCard}>
                        <View style={styles.cardTopRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.agencyName}>{hs.intersection}</Text>
                            <Text style={styles.agencyLoc}>
                              {hs.city}, {hs.state} · {hs.camera_type === 'red_light' ? '🚦 Red-Light / RTOR' : '⚡ Speed Camera'}
                            </Text>
                          </View>
                          {hs.citations_count !== null && hs.citations_count !== undefined && (
                            <View style={[styles.auditBadge, styles.auditBadgeWarn]}>
                              <Text style={[styles.auditBadgeText, { color: '#fbbf24' }]}>
                                {hs.citations_count.toLocaleString()} {hs.period_label?.includes('single-day') ? 'in 1 day' : 'citations/viol.'}
                              </Text>
                            </View>
                          )}
                        </View>
                        {hs.period_label && <Text style={styles.policyText}>{hs.period_label}</Text>}
                        {hs.rtor_share_note && <Text style={[styles.policyText, { color: '#94a3b8', marginTop: 3 }]}>{hs.rtor_share_note}</Text>}
                        <View style={styles.civicCardActions}>
                          <TouchableOpacity onPress={() => Linking.openURL(hs.source_url)}>
                            <Text style={styles.sourceCiteText}>Source: {hs.source_label} ↗</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </>
            ) : null}
          </View>
        ) : activeTab === 'compliance' ? (
          <View style={{ gap: 14 }}>
            <View style={styles.controlsCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <Text style={[styles.controlLabel, { marginTop: 0 }]}>STATUTORY COMPLIANCE SCANNER</Text>
                <StateDropdown
                  value={stateFilter}
                  onChange={setStateFilter}
                  allLabel="All Tracked States"
                  options={CIVIC_STATES.map(st => ({ value: st, label: st }))}
                />
              </View>
              <Text style={[styles.policyText, { marginTop: 8, color: '#94a3b8' }]}>
                Cross-checks primary Flock portal disclosures against California SB 34 (out-of-state/federal sharing ban), state retention-day caps (e.g. WA SB 6002’s 21-day cap), hidden search logs, and AB 645 calibration gaps.
              </Text>
            </View>

            {complianceLoading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="large" color="#f87171" />
                <Text style={styles.loadingText}>Scanning portals against state privacy laws…</Text>
              </View>
            ) : complianceError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>⚠️ {complianceError}</Text>
                <TouchableOpacity style={styles.retryBtn} onPress={loadCompliance}>
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : complianceFeed ? (
              <>
                <View style={styles.kpiGrid}>
                  <View style={[styles.kpiCard, { borderColor: '#ef444455' }]}>
                    <Text style={[styles.kpiValue, { color: '#f87171' }]}>
                      {complianceFeed.summary.sb34_cross_border_count}
                    </Text>
                    <Text style={styles.kpiLabel}>CA SB 34 Cross-Border Alerts</Text>
                  </View>
                  <View style={[styles.kpiCard, { borderColor: '#f59e0b55' }]}>
                    <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>
                      {complianceFeed.summary.retention_overruns_count}
                    </Text>
                    <Text style={styles.kpiLabel}>Retention Cap Overruns</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{complianceFeed.summary.unaudited_high_reach_count}</Text>
                    <Text style={styles.kpiLabel}>Unaudited 100+ Share Portals</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={[styles.kpiValue, { color: '#c084fc' }]}>
                      {complianceFeed.summary.calibration_gaps_count}
                    </Text>
                    <Text style={styles.kpiLabel}>Missing Online Calibration Logs</Text>
                  </View>
                </View>

                {complianceFeed.sb34_alerts.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>🚨 CA SB 34 OUT-OF-STATE / FEDERAL SHARING ALERTS</Text>
                    {complianceFeed.sb34_alerts.map(al => {
                      const nKey = `sb34-${al.slug}`;
                      const isOpen = openCompNoticeKey === nKey;
                      const letter = buildComplianceNoticeText('sb34', al);
                      return (
                        <View key={al.slug} style={[styles.agencyCard, { borderColor: '#ef444466' }]}>
                          <View style={styles.cardTopRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.agencyName}>{al.agency_name} (CA)</Text>
                              <Text style={styles.agencyLoc}>
                                {al.out_of_state_count} out-of-state + {al.federal_count} federal/fusion partners · {al.organization_count} total shares · Search Audit: {al.public_search_audit ? 'Published' : 'HIDDEN'}
                              </Text>
                            </View>
                            <View style={[styles.auditBadge, styles.alertBadge]}>
                              <Text style={[styles.auditBadgeText, { color: '#fca5a5' }]}>CA SB 34 FLAG</Text>
                            </View>
                          </View>
                          {al.sample_out_of_state.length > 0 && (
                            <Text style={[styles.policyText, { color: '#fca5a5' }]}>
                              Sample out-of-state agencies: {al.sample_out_of_state.slice(0, 6).join(' · ')}
                            </Text>
                          )}
                          <View style={styles.civicCardActions}>
                            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                              <TouchableOpacity
                                style={[styles.civicActionLink, { backgroundColor: '#7f1d1d', borderColor: '#ef4444' }]}
                                onPress={() => setOpenCompNoticeKey(isOpen ? null : nKey)}
                              >
                                <Text style={[styles.civicActionLinkText, { color: '#fecaca' }]}>
                                  {isOpen ? '▲ Hide AG Notice' : '⚖️ 1-Tap CA AG & City Attorney Notice'}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.civicActionLink}
                                onPress={() => setSelectedSlug(al.slug)}
                              >
                                <Text style={styles.civicActionLinkText}>Full Portal Dossier →</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                          {isOpen && (
                            <View style={[styles.policyBox, { marginTop: 10, borderColor: '#ef444466' }]}>
                              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                <Text style={[styles.sectionMiniTitle, { color: '#fca5a5', marginBottom: 0 }]}>CA SB 34 STATUTORY COMPLIANCE NOTICE</Text>
                                <TouchableOpacity
                                  style={[styles.civicActionLink, { backgroundColor: '#991b1b' }]}
                                  onPress={() => downloadTextFile(`sb34-notice-${al.slug}.txt`, letter)}
                                >
                                  <Text style={[styles.civicActionLinkText, { color: '#fff' }]}>⬇ Download Notice</Text>
                                </TouchableOpacity>
                              </View>
                              <Text style={[styles.policyText, { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 11.5 }]}>
                                {letter}
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}

                {complianceFeed.retention_overruns.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>⏱️ STATUTORY RETENTION CAP OVERRUNS</Text>
                    {complianceFeed.retention_overruns.map(ov => {
                      const nKey = `ret-${ov.slug}`;
                      const isOpen = openCompNoticeKey === nKey;
                      const letter = buildComplianceNoticeText('retention_overrun', ov);
                      return (
                        <View key={ov.slug} style={[styles.agencyCard, { borderColor: '#f59e0b66' }]}>
                          <View style={styles.cardTopRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.agencyName}>{ov.agency_name} ({ov.state})</Text>
                              <Text style={styles.agencyLoc}>
                                Discloses {ov.data_retention} days retention vs. {ov.retention_cap_days}-day cap ({ov.statute_or_vote})
                              </Text>
                            </View>
                            <View style={[styles.auditBadge, styles.auditBadgeWarn]}>
                              <Text style={[styles.auditBadgeText, { color: '#fbbf24' }]}>
                                +{ov.data_retention - ov.retention_cap_days}d OVER CAP
                              </Text>
                            </View>
                          </View>
                          <View style={styles.civicCardActions}>
                            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                              <TouchableOpacity
                                style={[styles.civicActionLink, { backgroundColor: '#78350f', borderColor: '#f59e0b' }]}
                                onPress={() => setOpenCompNoticeKey(isOpen ? null : nKey)}
                              >
                                <Text style={[styles.civicActionLinkText, { color: '#fde68a' }]}>
                                  {isOpen ? '▲ Hide Overrun Notice' : '📝 1-Tap State AG / Purge Notice'}
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                style={styles.civicActionLink}
                                onPress={() => setSelectedSlug(ov.slug)}
                              >
                                <Text style={styles.civicActionLinkText}>Open Dossier →</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                          {isOpen && (
                            <View style={[styles.policyBox, { marginTop: 10, borderColor: '#f59e0b66' }]}>
                              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                <Text style={[styles.sectionMiniTitle, { color: '#fbbf24', marginBottom: 0 }]}>STATUTORY RETENTION NOTICE</Text>
                                <TouchableOpacity
                                  style={[styles.civicActionLink, { backgroundColor: '#b45309' }]}
                                  onPress={() => downloadTextFile(`retention-overrun-${ov.slug}.txt`, letter)}
                                >
                                  <Text style={[styles.civicActionLinkText, { color: '#fff' }]}>⬇ Download Notice</Text>
                                </TouchableOpacity>
                              </View>
                              <Text style={[styles.policyText, { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 11.5 }]}>
                                {letter}
                              </Text>
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </View>
                )}

                {complianceFeed.unaudited_high_reach.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>🙈 HIDING SEARCH AUDIT LOGS + 100+ OUTSIDE AGENCIES</Text>
                    {complianceFeed.unaudited_high_reach.slice(0, 15).map(u => (
                      <TouchableOpacity
                        key={u.slug}
                        style={styles.agencyCard}
                        onPress={() => setSelectedSlug(u.slug)}
                        activeOpacity={0.85}
                      >
                        <View style={styles.cardTopRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.agencyName}>{u.agency_name} ({u.state})</Text>
                            <Text style={styles.agencyLoc}>
                              {u.organization_count ?? 0} partner agencies · {u.data_retention ? `${u.data_retention}d retention` : 'Retention undisclosed'} · {u.total_cameras ?? 0} cameras
                            </Text>
                          </View>
                          <View style={[styles.auditBadge, styles.alertBadge]}>
                            <Text style={[styles.auditBadgeText, { color: '#fca5a5' }]}>LOG HIDDEN</Text>
                          </View>
                        </View>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </>
            ) : null}
          </View>
        ) : activeTab === 'retail' ? (
          <View style={{ gap: 14 }}>
            <View style={styles.controlsCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <Text style={[styles.controlLabel, { marginTop: 0 }]}>FOIA-EXEMPT PRIVATE &amp; RETAIL SHADOW GRID</Text>
                <StateDropdown
                  value={stateFilter}
                  onChange={setStateFilter}
                  allLabel="All 30+ States"
                  options={CIVIC_STATES.map(st => ({ value: st, label: st }))}
                />
              </View>
              <Text style={[styles.policyText, { marginTop: 8, color: '#94a3b8' }]}>
                Big-box retailers, mall REITs, and HOAs run private ALPR networks outside public-records laws while feeding scans to police. Generate a 1-tap Corporate Privacy Escalation letter below.
              </Text>
            </View>

            {retailLoading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="large" color="#fbbf24" />
                <Text style={styles.loadingText}>Indexing private &amp; retail ALPR networks…</Text>
              </View>
            ) : retailError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>⚠️ {retailError}</Text>
                <TouchableOpacity style={styles.retryBtn} onPress={loadRetail}>
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : retailFeed ? (
              <>
                <View style={styles.kpiGrid}>
                  <View style={[styles.kpiCard, { borderColor: '#f59e0b55' }]}>
                    <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>
                      {retailFeed.summary.total_private_cameras.toLocaleString()}
                    </Text>
                    <Text style={styles.kpiLabel}>Mapped Private / Retail Poles</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{retailFeed.summary.brands_count}</Text>
                    <Text style={styles.kpiLabel}>Corporate &amp; HOA Entities</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{retailFeed.summary.states_count}</Text>
                    <Text style={styles.kpiLabel}>States Affected</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={[styles.kpiValue, { color: '#c084fc' }]}>
                      {retailFeed.summary.hoa_cameras_count}
                    </Text>
                    <Text style={styles.kpiLabel}>HOA &amp; Gate Cameras</Text>
                  </View>
                </View>

                <Text style={styles.civicSectionTitle}>CORPORATE RETAIL &amp; LANDLORD SCORECARD</Text>
                {retailFeed.brands.map(b => {
                  const rKey = `${b.brand_key}-${b.brand_name}`;
                  const isOpen = openRetailNoticeKey === rKey;
                  const letter = buildRetailOptOutText(b);
                  const firstSample = b.samples?.[0];
                  return (
                    <View key={rKey} style={styles.agencyCard}>
                      <View style={styles.cardTopRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.agencyName}>{b.brand_name}</Text>
                          <Text style={styles.agencyLoc}>
                            {b.camera_count.toLocaleString()} mapped cameras · {b.states_count} state{b.states_count === 1 ? '' : 's'} · Vendors: {b.vendors.join(', ')}
                          </Text>
                        </View>
                        <View style={[styles.auditBadge, styles.auditBadgeWarn]}>
                          <Text style={[styles.auditBadgeText, { color: '#fbbf24' }]}>FOIA-EXEMPT</Text>
                        </View>
                      </View>
                      {b.top_cities.length > 0 && (
                        <Text style={[styles.policyText, { color: '#cbd5e1', marginTop: 4 }]}>
                          Top hotspots: {b.top_cities.map(c => `${c.city} (${c.count})`).join(' · ')}
                        </Text>
                      )}
                      <View style={styles.civicCardActions}>
                        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                          <TouchableOpacity
                            style={[styles.civicActionLink, { backgroundColor: '#78350f', borderColor: '#f59e0b' }]}
                            onPress={() => setOpenRetailNoticeKey(isOpen ? null : rKey)}
                          >
                            <Text style={[styles.civicActionLinkText, { color: '#fde68a' }]}>
                              {isOpen ? '▲ Hide Privacy Letter' : '📩 1-Tap Corporate Opt-Out / Counsel Letter'}
                            </Text>
                          </TouchableOpacity>
                          {firstSample && (
                            <TouchableOpacity
                              style={styles.civicActionLink}
                              onPress={() => navigate(`/evidence?lat=${firstSample.lat.toFixed(5)}&lon=${firstSample.lon.toFixed(5)}`)}
                            >
                              <Text style={styles.civicActionLinkText}>🔎 Inspect Sample Lot →</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                      {isOpen && (
                        <View style={[styles.policyBox, { marginTop: 10, borderColor: '#f59e0b66' }]}>
                          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <Text style={[styles.sectionMiniTitle, { color: '#fbbf24', marginBottom: 0 }]}>CORPORATE PRIVACY ESCALATION NOTICE</Text>
                            <TouchableOpacity
                              style={[styles.civicActionLink, { backgroundColor: '#b45309' }]}
                              onPress={() => downloadTextFile(`privacy-notice-${b.brand_key}.txt`, letter)}
                            >
                              <Text style={[styles.civicActionLinkText, { color: '#fff' }]}>⬇ Download Notice</Text>
                            </TouchableOpacity>
                          </View>
                          <Text style={[styles.policyText, { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 11.5 }]}>
                            {letter}
                          </Text>
                        </View>
                      )}
                    </View>
                  );
                })}
              </>
            ) : null}
          </View>
        ) : activeTab === 'civic' ? (
          <View style={{ gap: 14 }}>
            {/* State Dropdown Filter for Civic Feed */}
            <View style={styles.controlsCard}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                <Text style={[styles.controlLabel, { marginTop: 0 }]}>JURISDICTION &amp; COUNCIL RADAR FILTER</Text>
                <StateDropdown
                  value={stateFilter}
                  onChange={setStateFilter}
                  allLabel="All Tracked States"
                  options={CIVIC_STATES.map(st => ({ value: st, label: st }))}
                />
              </View>
              <View style={[styles.auditRow, { marginTop: 10 }]}>
                {(
                  [
                    ['all', 'All Radar Statuses'],
                    ['pending_vote', '🗳️ Pending Vote'],
                    ['terminated', '✕ Cancelled'],
                    ['paused', '⏸ Paused'],
                    ['approved', '✓ Approved'],
                  ] as const
                ).map(([key, label]) => {
                  const active = radarStatusFilter === key;
                  return (
                    <TouchableOpacity
                      key={key}
                      style={[styles.auditPill, active && styles.auditPillActive]}
                      onPress={() => setRadarStatusFilter(key)}
                    >
                      <Text style={[styles.auditPillText, active && styles.auditPillTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {civicLoading ? (
              <View style={styles.loadingBox}>
                <ActivityIndicator size="large" color="#4ade80" />
                <Text style={styles.loadingText}>Loading legal &amp; contract records…</Text>
              </View>
            ) : civicError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>⚠️ {civicError}</Text>
                <TouchableOpacity style={styles.retryBtn} onPress={loadCivic}>
                  <Text style={styles.retryBtnText}>Retry</Text>
                </TouchableOpacity>
              </View>
            ) : civicFeed ? (
              <>
                <View style={styles.kpiGrid}>
                  <View style={styles.kpiCard}>
                    <Text style={styles.kpiValue}>{civicFeed.summary.total_actions}</Text>
                    <Text style={styles.kpiLabel}>Laws &amp; Enforcement Actions</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>
                      {civicFeed.summary.terminated_or_switched}
                    </Text>
                    <Text style={styles.kpiLabel}>Cancelled / Switched Cities</Text>
                  </View>
                  <View style={styles.kpiCard}>
                    <Text style={[styles.kpiValue, { color: '#60a5fa' }]}>
                      {civicFeed.summary.state_laws_count}
                    </Text>
                    <Text style={styles.kpiLabel}>Statewide Statutory Caps</Text>
                  </View>
                  <View style={[styles.kpiCard, { borderColor: '#ef444444' }]}>
                    <Text style={[styles.kpiValue, { color: '#f87171' }]}>
                      {civicFeed.summary.incidents_count ?? 0}
                    </Text>
                    <Text style={styles.kpiLabel}>Documented Misuse Cases</Text>
                  </View>
                  <View style={[styles.kpiCard, { borderColor: '#4ade8044' }]}>
                    <Text style={[styles.kpiValue, { color: '#4ade80' }]}>
                      {civicFeed.summary.federal_awards_count ?? 0}
                    </Text>
                    <Text style={styles.kpiLabel}>Federal Awards (USASpending)</Text>
                  </View>
                  <View style={[styles.kpiCard, { borderColor: '#3b82f644' }]}>
                    <Text style={[styles.kpiValue, { color: '#93c5fd' }]}>
                      {civicFeed.summary.foia_requests_count ?? 0}
                    </Text>
                    <Text style={styles.kpiLabel}>Filed FOIAs (MuckRock)</Text>
                  </View>
                  <View style={[styles.kpiCard, { borderColor: '#ef444444' }]}>
                    <Text style={[styles.kpiValue, { color: '#fca5a5' }]}>
                      {civicFeed.summary.court_cases_count ?? 0}
                    </Text>
                    <Text style={styles.kpiLabel}>Court Dockets (CourtListener)</Text>
                  </View>
                  <View style={[styles.kpiCard, { borderColor: '#f59e0b55' }]}>
                    <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>
                      {civicFeed.summary.radar_events_count ?? 0}
                    </Text>
                    <Text style={styles.kpiLabel}>
                      Council Radar ({civicFeed.summary.radar_pending_count ?? 0} pending · {civicFeed.summary.radar_terminated_count ?? 0} cut)
                    </Text>
                  </View>
                </View>

                {civicFeed.radar_events && civicFeed.radar_events.length > 0 && (() => {
                  const filteredRadar =
                    radarStatusFilter === 'all'
                      ? civicFeed.radar_events
                      : civicFeed.radar_events.filter(ev => ev.event_status === radarStatusFilter);
                  return (
                    <View style={{ gap: 10 }}>
                      <Text style={[styles.civicSectionTitle, { color: '#fbbf24' }]}>
                        🏛️ PRE-INSTALL COUNCIL VOTES &amp; CANCELLATION RADAR ({filteredRadar.length})
                      </Text>
                      {filteredRadar.map(ev => {
                        const isTerminated = ev.event_status === 'terminated';
                        const isPending = ev.event_status === 'pending_vote';
                        const badgeColor = isTerminated ? '#4ade80' : isPending ? '#fbbf24' : ev.event_status === 'paused' ? '#f87171' : '#93c5fd';
                        return (
                          <View key={ev.event_key} style={[styles.agencyCard, isPending && { borderColor: '#f59e0b55' }]}>
                            <View style={styles.cardTopRow}>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.agencyName}>{ev.title}</Text>
                                <Text style={styles.agencyLoc}>
                                  {ev.jurisdiction_name} · {ev.vendor}
                                  {ev.published_at ? ` · ${String(ev.published_at).slice(0, 10)}` : ''}
                                </Text>
                              </View>
                              <View style={[styles.auditBadge, isTerminated ? styles.auditBadgeOk : styles.auditBadgeWarn]}>
                                <Text style={[styles.auditBadgeText, { color: badgeColor }]}>
                                  {ev.event_status.replace(/_/g, ' ').toUpperCase()}
                                </Text>
                              </View>
                            </View>
                            <View style={styles.civicCardActions}>
                              {ev.agency_slug && (
                                <TouchableOpacity
                                  style={styles.civicActionLink}
                                  onPress={() => setSelectedSlug(ev.agency_slug!)}
                                >
                                  <Text style={styles.civicActionLinkText}>Open Agency Dossier →</Text>
                                </TouchableOpacity>
                              )}
                              <TouchableOpacity onPress={() => Linking.openURL(ev.source_url)}>
                                <Text style={styles.sourceCiteText}>Source: {ev.source_label} ↗</Text>
                              </TouchableOpacity>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  );
                })()}

                {civicFeed.contracts.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>MUNICIPAL CONTRACT SPEND &amp; TERMINATIONS</Text>
                    {civicFeed.contracts.map(c => {
                      const isStopped = c.status === 'terminated' || c.status === 'switched' || c.status === 'expired';
                      return (
                        <View key={c.contract_key} style={styles.agencyCard}>
                          <View style={styles.cardTopRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.agencyName}>
                                {c.city}, {c.state} · {c.vendor}
                              </Text>
                              <Text style={styles.agencyLoc}>
                                {c.contract_value_usd ? `$${c.contract_value_usd.toLocaleString()} contract` : 'Baseline per-camera deployment'}
                                {c.annual_cost_usd ? ` · ~$${c.annual_cost_usd.toLocaleString()}/yr` : ''}
                                {c.camera_count ? ` · ${c.camera_count} cameras` : ''}
                              </Text>
                            </View>
                            <View
                              style={[
                                styles.auditBadge,
                                isStopped ? styles.auditBadgeOk : styles.auditBadgeWarn,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.auditBadgeText,
                                  isStopped ? { color: '#4ade80' } : { color: '#fbbf24' },
                                ]}
                              >
                                {c.status.toUpperCase()}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.policyText}>{c.notes}</Text>
                          <View style={styles.civicCardActions}>
                            {c.agency_slug && (
                              <TouchableOpacity
                                style={styles.civicActionLink}
                                onPress={() => setSelectedSlug(c.agency_slug!)}
                              >
                                <Text style={styles.civicActionLinkText}>Inspect Portal Dossier →</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity onPress={() => Linking.openURL(c.source_url)}>
                              <Text style={styles.sourceCiteText}>Source: {c.source_label} ↗</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}

                {civicFeed.actions.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>ENFORCEMENT ACTIONS, LAWSUITS &amp; STATE STATUTES</Text>
                    {civicFeed.actions.map(act => {
                      const isStatute = act.action_type === 'statute_cap';
                      return (
                        <View key={act.action_key} style={styles.agencyCard}>
                          <View style={styles.cardTopRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.agencyName}>{act.headline}</Text>
                              <Text style={styles.agencyLoc}>
                                {act.jurisdiction_name} · {act.state} · {act.action_date}
                              </Text>
                            </View>
                            <View
                              style={[
                                styles.auditBadge,
                                isStatute ? styles.statuteBadge : styles.alertBadge,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.auditBadgeText,
                                  { color: isStatute ? '#93c5fd' : '#fca5a5' },
                                ]}
                              >
                                {act.statute_or_vote || act.action_type.toUpperCase()}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.policyText}>{act.summary}</Text>
                          <View style={styles.civicCardActions}>
                            {act.agency_slug && (
                              <TouchableOpacity
                                style={styles.civicActionLink}
                                onPress={() => setSelectedSlug(act.agency_slug!)}
                              >
                                <Text style={styles.civicActionLinkText}>Open Agency Dossier →</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity onPress={() => Linking.openURL(act.source_url)}>
                              <Text style={styles.sourceCiteText}>Source: {act.source_label} ↗</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}
                {civicFeed.incidents && civicFeed.incidents.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>DOCUMENTED MISUSE &amp; AUDIT VIOLATIONS</Text>
                    {civicFeed.incidents.map(inc => (
                      <View key={inc.incident_key} style={[styles.agencyCard, { borderColor: '#ef444444' }]}>
                        <View style={styles.cardTopRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.agencyName}>{inc.headline}</Text>
                            <Text style={styles.agencyLoc}>
                              {inc.jurisdiction_name} · {inc.state} · {inc.incident_date}
                            </Text>
                          </View>
                          <View style={[styles.auditBadge, styles.alertBadge]}>
                            <Text style={[styles.auditBadgeText, { color: '#fca5a5' }]}>
                              {inc.category.replace(/_/g, ' ').toUpperCase()}
                            </Text>
                          </View>
                        </View>
                        <Text style={styles.policyText}>{inc.summary}</Text>
                        <View style={styles.civicCardActions}>
                          {inc.agency_slug && (
                            <TouchableOpacity
                              style={styles.civicActionLink}
                              onPress={() => setSelectedSlug(inc.agency_slug!)}
                            >
                              <Text style={styles.civicActionLinkText}>Open Agency Dossier →</Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity onPress={() => Linking.openURL(inc.source_url)}>
                            <Text style={styles.sourceCiteText}>Source: {inc.source_label} ↗</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                  </View>
                )}

                {civicFeed.federal_awards && civicFeed.federal_awards.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>FEDERAL ALPR CONTRACTS &amp; JAG GRANTS (USASPENDING.GOV)</Text>
                    {civicFeed.federal_awards.map(aw => (
                      <View key={aw.award_id} style={styles.agencyCard}>
                        <View style={styles.cardTopRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.agencyName}>
                              {aw.recipient_name} · ${Math.round(aw.amount_usd).toLocaleString()}
                            </Text>
                            <Text style={styles.agencyLoc}>
                              {aw.awarding_agency} {aw.state ? `· ${aw.state}` : ''} {aw.start_date ? `· ${aw.start_date}` : ''}
                            </Text>
                          </View>
                          <View style={[styles.auditBadge, styles.auditBadgeOk]}>
                            <Text style={[styles.auditBadgeText, { color: '#4ade80' }]}>
                              FEDERAL {aw.award_type.toUpperCase()}
                            </Text>
                          </View>
                        </View>
                        <Text style={styles.policyText}>{aw.description}</Text>
                        <View style={styles.civicCardActions}>
                          {aw.agency_slug && (
                            <TouchableOpacity
                              style={styles.civicActionLink}
                              onPress={() => setSelectedSlug(aw.agency_slug!)}
                            >
                              <Text style={styles.civicActionLinkText}>Inspect Portal Dossier →</Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity onPress={() => Linking.openURL(aw.source_url)}>
                            <Text style={styles.sourceCiteText}>USASpending Award #{aw.award_id} ↗</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                  </View>
                )}

                {civicFeed.foia_requests && civicFeed.foia_requests.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>FILED FOIA / PUBLIC RECORDS REQUESTS (MUCKROCK)</Text>
                    {civicFeed.foia_requests.map(fr => {
                      const isDone = fr.status === 'done';
                      return (
                        <View key={fr.request_id} style={styles.agencyCard}>
                          <View style={styles.cardTopRow}>
                            <View style={{ flex: 1 }}>
                              <Text style={styles.agencyName}>{fr.title}</Text>
                              <Text style={styles.agencyLoc}>
                                {fr.agency_name}
                                {fr.city ? ` · ${fr.city}` : ''}
                                {fr.state ? ` · ${fr.state}` : ''}
                                {fr.submitted_at ? ` · Filed ${fr.submitted_at}` : ''}
                              </Text>
                            </View>
                            <View
                              style={[
                                styles.auditBadge,
                                isDone ? styles.auditBadgeOk : styles.statuteBadge,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.auditBadgeText,
                                  { color: isDone ? '#4ade80' : '#93c5fd' },
                                ]}
                              >
                                {isDone ? 'DISCLOSURE RELEASED ✓' : fr.status.toUpperCase()}
                              </Text>
                            </View>
                          </View>
                          <View style={styles.civicCardActions}>
                            {fr.agency_slug && (
                              <TouchableOpacity
                                style={styles.civicActionLink}
                                onPress={() => setSelectedSlug(fr.agency_slug!)}
                              >
                                <Text style={styles.civicActionLinkText}>Open Agency Dossier →</Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity onPress={() => Linking.openURL(fr.foia_url)}>
                              <Text style={styles.sourceCiteText}>View FOIA #{fr.request_id} on MuckRock ↗</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                )}

                {civicFeed.court_cases && civicFeed.court_cases.length > 0 && (
                  <View style={{ gap: 10 }}>
                    <Text style={styles.civicSectionTitle}>FEDERAL COURT DOCKETS &amp; LAWSUITS (COURTLISTENER)</Text>
                    {civicFeed.court_cases.map(cc => (
                      <View key={cc.case_key} style={[styles.agencyCard, { borderColor: '#ef444444' }]}>
                        <View style={styles.cardTopRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.agencyName}>{cc.case_name}</Text>
                            <Text style={styles.agencyLoc}>
                              {cc.court || 'Federal Court'}
                              {cc.docket_number ? ` · Docket #${cc.docket_number}` : ''}
                              {cc.date_filed ? ` · Filed ${cc.date_filed}` : ''}
                            </Text>
                          </View>
                        </View>
                        <View style={styles.civicCardActions}>
                          {cc.agency_slug && (
                            <TouchableOpacity
                              style={styles.civicActionLink}
                              onPress={() => setSelectedSlug(cc.agency_slug!)}
                            >
                              <Text style={styles.civicActionLinkText}>Open Agency Dossier →</Text>
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity onPress={() => Linking.openURL(cc.case_url)}>
                            <Text style={styles.sourceCiteText}>View Docket on CourtListener ↗</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </>
            ) : null}
          </View>
        ) : (
          <>
        {/* National / Filtered KPI Strip */}
        {summary && (
          <View style={styles.kpiGrid}>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiValue}>{summary.total_matching.toLocaleString()}</Text>
              <Text style={styles.kpiLabel}>
                Portals ({summary.states_count} {summary.states_count === 1 ? 'State' : 'States'})
              </Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={styles.kpiValue}>{summary.total_cameras.toLocaleString()}</Text>
              <Text style={styles.kpiLabel}>Reported Cameras</Text>
            </View>
            <View style={[styles.kpiCard, styles.kpiCardWarn]}>
              <Text style={[styles.kpiValue, { color: '#fbbf24' }]}>
                {summary.unaudited_count.toLocaleString()}
              </Text>
              <Text style={styles.kpiLabel}>Hiding Search Logs</Text>
            </View>
            <View style={styles.kpiCard}>
              <Text style={[styles.kpiValue, { color: '#4ade80' }]}>
                {summary.max_retention_days ? `${summary.max_retention_days}d` : '—'}
              </Text>
              <Text style={styles.kpiLabel}>
                Max Retention · {formatCompact(summary.max_sharing_partners)} max shares
              </Text>
            </View>
          </View>
        )}

        {/* Search + Copy Share Link Row */}
        <View style={styles.controlsCard}>
          <View style={styles.searchRow}>
            <TextInput
              style={styles.searchInput}
              placeholder="Search city, county, or department (e.g. Oakland, San Diego, Mesa)..."
              placeholderTextColor="#64748b"
              value={searchText}
              onChangeText={setSearchText}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searchText.length > 0 && (
              <TouchableOpacity style={styles.clearBtn} onPress={() => setSearchText('')}>
                <Text style={styles.clearBtnText}>✕</Text>
              </TouchableOpacity>
            )}
            {statesList.length > 0 && (
              <StateDropdown
                value={stateFilter}
                onChange={setStateFilter}
                allLabel={`All States (${statesList.length})`}
                options={statesList.map(st => ({
                  value: st.state,
                  label: `${st.state} (${st.count})`,
                }))}
              />
            )}
            <TouchableOpacity
              style={styles.shareFilterBtn}
              onPress={() => copyShareUrl('toolbar')}
            >
              <Text style={styles.shareFilterBtnText}>
                {copiedShareKey === 'toolbar' ? '✓ Link Copied' : '🔗 Share View'}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Sort Leaderboard Tabs */}
          <Text style={styles.controlLabel}>RANK LEADERBOARD BY</Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.pillRow}
          >
            {SORT_OPTIONS.map(opt => {
              const active = sortBy === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.sortPill, active && styles.sortPillActive]}
                  onPress={() => {
                    setSortBy(opt.key);
                    try {
                      track('portals_sort', { sort: opt.key });
                    } catch {}
                  }}
                >
                  <Text style={[styles.sortPillText, active && styles.sortPillTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {/* Search Audit Filter */}
          <View style={styles.auditRow}>
            {AUDIT_OPTIONS.map(opt => {
              const active = auditFilter === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.auditPill, active && styles.auditPillActive]}
                  onPress={() => setAuditFilter(opt.key)}
                >
                  <Text style={[styles.auditPillText, active && styles.auditPillTextActive]}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Results Count */}
        <View style={styles.resultsBar}>
          <Text style={styles.resultsText}>
            Showing {agencies.length.toLocaleString()} of {totalMatching.toLocaleString()} matching portals
            {stateFilter ? ` in ${stateFilter}` : ''}
          </Text>
          {(stateFilter || debouncedQuery || auditFilter !== 'all') && (
            <TouchableOpacity
              onPress={() => {
                setStateFilter('');
                setSearchText('');
                setAuditFilter('all');
              }}
            >
              <Text style={styles.resetFiltersText}>Reset Filters</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Error / Loading / List */}
        {loading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color="#4ade80" />
            <Text style={styles.loadingText}>Loading agency transparency portals…</Text>
          </View>
        ) : error ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>⚠️ {error}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={loadDirectory}>
              <Text style={styles.retryBtnText}>Retry</Text>
            </TouchableOpacity>
          </View>
        ) : agencies.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>No verified agency portals matched your filter</Text>
            <Text style={styles.emptySub}>
              Try clearing the search query or switching back to All States.
            </Text>
          </View>
        ) : (
          <View style={styles.list}>
            {agencies.map((ag, idx) => {
              const rank = idx + 1;
              const retention = ag.data_retention;
              const retentionColor =
                retention && retention >= 365
                  ? '#f87171'
                  : retention && retention >= 90
                    ? '#fbbf24'
                    : '#e2e8f0';
              const isUnaudited = ag.public_search_audit === false;
              const locationLine = [ag.city, ag.county && ag.county !== ag.city ? `${ag.county} County` : null, ag.state]
                .filter(Boolean)
                .join(' · ');

              return (
                <TouchableOpacity
                  key={ag.slug}
                  style={styles.agencyCard}
                  activeOpacity={0.85}
                  onPress={() => setSelectedSlug(ag.slug)}
                >
                  <View style={styles.cardTopRow}>
                    <View style={styles.cardTitleGroup}>
                      <View
                        style={[
                          styles.rankBadge,
                          rank <= 3 && styles.rankBadgeTop,
                        ]}
                      >
                        <Text
                          style={[
                            styles.rankBadgeText,
                            rank <= 3 && styles.rankBadgeTextTop,
                          ]}
                        >
                          #{rank}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.agencyName}>{ag.agency_name}</Text>
                        <Text style={styles.agencyLoc}>
                          {locationLine} · {ag.agency_type || 'Agency'}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        styles.auditBadge,
                        isUnaudited ? styles.auditBadgeWarn : styles.auditBadgeOk,
                      ]}
                    >
                      <Text
                        style={[
                          styles.auditBadgeText,
                          isUnaudited ? { color: '#fbbf24' } : { color: '#4ade80' },
                        ]}
                      >
                        {isUnaudited ? 'Audit Hidden' : ag.public_search_audit ? 'Audit Published ✓' : 'Portal Verified'}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.cardStatsRow}>
                    <View style={styles.cardStatCell}>
                      <Text style={styles.cardStatLabel}>Retention</Text>
                      <Text style={[styles.cardStatValue, { color: retentionColor }]}>
                        {retention ? `${retention.toLocaleString()} days` : '—'}
                      </Text>
                    </View>
                    <View style={styles.cardStatCell}>
                      <Text style={styles.cardStatLabel}>Outside Agencies</Text>
                      <Text style={styles.cardStatValue}>
                        {ag.organization_count !== null && ag.organization_count !== undefined
                          ? `${ag.organization_count.toLocaleString()}`
                          : '—'}
                      </Text>
                    </View>
                    <View style={styles.cardStatCell}>
                      <Text style={styles.cardStatLabel}>30d Vehicles</Text>
                      <Text style={styles.cardStatValue}>{formatCompact(ag.vehicles_captured)}</Text>
                    </View>
                    <View style={styles.cardStatCell}>
                      <Text style={styles.cardStatLabel}>Fleet / Searches</Text>
                      <Text style={styles.cardStatValue}>
                        {ag.total_cameras ?? '—'} cam · {formatCompact(ag.total_searches)}
                      </Text>
                    </View>
                  </View>
                </TouchableOpacity>
              );
            })}

            {agencies.length < totalMatching && (
              <TouchableOpacity
                style={styles.loadMoreBtn}
                onPress={handleLoadMore}
                disabled={loadingMore}
              >
                <Text style={styles.loadMoreText}>
                  {loadingMore
                    ? 'Loading more agencies…'
                    : `Load Next ${Math.min(PAGE_SIZE, totalMatching - agencies.length)} Agencies (${(totalMatching - agencies.length).toLocaleString()} remaining)`}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
          </>
        )}

        {/* Attribution Footer */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>
            Data sourced from public Flock Safety transparency portals aggregated by Eyes on Flock (CC BY-SA 4.0).
            Want to opt out or avoid ALPR corridors while driving?
          </Text>
          <View style={styles.footerActions}>
            <TouchableOpacity style={styles.footerBtn} onPress={() => navigate('/')}>
              <Text style={styles.footerBtnText}>Open Privacy Router →</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.footerBtn, { backgroundColor: '#4ade8022', borderColor: '#4ade8055' }]}
              onPress={() => navigate('/lockdown')}
            >
              <Text style={[styles.footerBtnText, { color: '#4ade80' }]}>🛡️ Commuter Lockdown</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      {/* Full Agency Accountability Dossier Modal */}
      <Modal
        visible={!!selectedSlug}
        animationType="fade"
        transparent
        onRequestClose={() => setSelectedSlug('')}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={styles.modalEyebrow}>AGENCY TRANSPARENCY DOSSIER</Text>
                <Text style={styles.modalTitle}>
                  {detail?.agency_name || 'Loading agency dossier…'}
                </Text>
                {detail && (
                  <Text style={styles.modalSub}>
                    {[detail.city, detail.county ? `${detail.county} County` : null, detail.state]
                      .filter(Boolean)
                      .join(' · ')}
                    {detail.population ? ` · Pop. ${detail.population.toLocaleString()}` : ''}
                  </Text>
                )}
              </View>
              <TouchableOpacity style={styles.modalCloseBtn} onPress={() => setSelectedSlug('')}>
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {detailLoading ? (
              <View style={styles.modalLoading}>
                <ActivityIndicator size="large" color="#4ade80" />
              </View>
            ) : !detail ? (
              <View style={styles.modalLoading}>
                <Text style={styles.errorText}>Portal record not found.</Text>
              </View>
            ) : (
              <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalBody}>
                {/* Action Buttons */}
                <View style={styles.modalActionRow}>
                  <TouchableOpacity
                    style={styles.modalPrimaryBtn}
                    onPress={() => Linking.openURL(detail.portal_url)}
                  >
                    <Text style={styles.modalPrimaryBtnText}>Open Official Flock Portal ↗</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalSecondaryBtn, showFoiaDraft && { borderColor: '#4ade80', backgroundColor: '#052e16' }]}
                    onPress={() => {
                      setShowFoiaDraft(v => !v);
                      try {
                        track('foia_generator_toggled', { slug: detail.slug, state: detail.state });
                      } catch {}
                    }}
                  >
                    <Text style={[styles.modalSecondaryBtnText, showFoiaDraft && { color: '#4ade80' }]}>
                      {showFoiaDraft ? '▲ Hide FOIA Draft' : '📝 Generate FOIA Request'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.modalSecondaryBtn}
                    onPress={() =>
                      Linking.openURL(
                        `https://www.muckrock.com/foi/list/?q=${encodeURIComponent(`${detail.agency_name} Flock`)}`
                      )
                    }
                  >
                    <Text style={styles.modalSecondaryBtnText}>🔎 Search MuckRock FOIAs ↗</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.modalSecondaryBtn}
                    onPress={() => {
                      const slug = detail.slug;
                      setSelectedSlug('');
                      navigate('/evidence');
                      try {
                        track('portal_modal_evidence_click', { slug });
                      } catch {}
                    }}
                  >
                    <Text style={[styles.modalSecondaryBtnText, { color: '#c084fc' }]}>
                      ⚖️ Lookup &amp; Case Exhibit →
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.modalSecondaryBtn}
                    onPress={() => copyShareUrl(`modal-${detail.slug}`, detail.slug)}
                  >
                    <Text style={styles.modalSecondaryBtnText}>
                      {copiedShareKey === `modal-${detail.slug}` ? '✓ Link Copied' : '🔗 Copy Direct Link'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <ProMonitorForm
                  requestKind="agency_alert"
                  targetSlug={detail.slug}
                  targetLabel={detail.agency_name}
                  heading={`🔔 Monitor ${detail.agency_name} Policy & Sharing Changes`}
                  subheading="Get notified when retention limits, public search audit visibility, or outside partner agencies change — or join the Historical Snapshot / Pro beta."
                />

                {showFoiaDraft && (
                  <View style={[styles.policyBox, { borderColor: '#4ade8066', gap: 8 }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <Text style={[styles.sectionMiniTitle, { color: '#4ade80', marginBottom: 0 }]}>
                        STATE-LAW FOIA / PUBLIC RECORDS REQUEST TEMPLATE ({detail.state})
                      </Text>
                      <TouchableOpacity
                        style={[styles.modalPrimaryBtn, { backgroundColor: '#15803d', paddingVertical: 6, paddingHorizontal: 10 }]}
                        onPress={() => {
                          try {
                            const txt = buildFoiaRequestText(detail);
                            if (typeof navigator !== 'undefined' && navigator.clipboard) {
                              navigator.clipboard.writeText(txt);
                            }
                            track('foia_letter_copied', { slug: detail.slug, state: detail.state });
                            setCopiedShareKey(`foia-${detail.slug}`);
                            setTimeout(() => setCopiedShareKey(prev => (prev === `foia-${detail.slug}` ? null : prev)), 2200);
                          } catch {}
                        }}
                      >
                        <Text style={styles.modalPrimaryBtnText}>
                          {copiedShareKey === `foia-${detail.slug}` ? '✓ FOIA Letter Copied' : '📋 Copy Request Letter'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={[styles.policyText, { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 11.5 }]}>
                      {buildFoiaRequestText(detail)}
                    </Text>
                  </View>
                )}

                {/* Metrics Grid */}
                <View style={styles.detailGrid}>
                  <View style={styles.detailMetric}>
                    <Text style={styles.detailMetricLabel}>Data Retention</Text>
                    <Text style={styles.detailMetricVal}>
                      {detail.data_retention ? `${detail.data_retention.toLocaleString()} days` : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailMetric}>
                    <Text style={styles.detailMetricLabel}>Cameras Reported</Text>
                    <Text style={styles.detailMetricVal}>
                      {detail.total_cameras !== null && detail.total_cameras !== undefined
                        ? detail.total_cameras.toLocaleString()
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailMetric}>
                    <Text style={styles.detailMetricLabel}>30d Captures</Text>
                    <Text style={styles.detailMetricVal}>
                      {detail.vehicles_captured !== null && detail.vehicles_captured !== undefined
                        ? detail.vehicles_captured.toLocaleString()
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailMetric}>
                    <Text style={styles.detailMetricLabel}>30d Searches</Text>
                    <Text style={styles.detailMetricVal}>
                      {detail.total_searches !== null && detail.total_searches !== undefined
                        ? detail.total_searches.toLocaleString()
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailMetric}>
                    <Text style={styles.detailMetricLabel}>Hotlist Hits (30d)</Text>
                    <Text style={styles.detailMetricVal}>
                      {detail.hotlist_hits !== null && detail.hotlist_hits !== undefined
                        ? `${detail.hotlist_hits.toLocaleString()}${detail.hotlist_hit_rate !== null && detail.hotlist_hit_rate !== undefined ? ` (${(detail.hotlist_hit_rate * 100).toFixed(3)}%)` : ''}`
                        : '—'}
                    </Text>
                  </View>
                  <View style={styles.detailMetric}>
                    <Text style={styles.detailMetricLabel}>Public Search Audit</Text>
                    <Text
                      style={[
                        styles.detailMetricVal,
                        { color: detail.public_search_audit ? '#4ade80' : '#fbbf24' },
                      ]}
                    >
                      {detail.public_search_audit ? 'Published ✓' : 'Not Publicly Published'}
                    </Text>
                  </View>
                </View>

                {/* Civic Enforcement Actions & Municipal Contract */}
                {detail.actions && detail.actions.length > 0 && (
                  <View style={styles.policyBox}>
                    <Text style={styles.sectionMiniTitle}>LEGAL ACTIONS &amp; STATE STATUTES</Text>
                    <View style={{ gap: 8 }}>
                      {detail.actions.map(act => (
                        <View key={act.action_key} style={styles.dossierCivicItem}>
                          <Text style={styles.dossierCivicTitle}>
                            {act.statute_or_vote ? `[${act.statute_or_vote}] ` : ''}{act.headline}
                          </Text>
                          <Text style={styles.policyText}>{act.summary}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                {detail.contract && (
                  <View style={styles.policyBox}>
                    <Text style={styles.sectionMiniTitle}>MUNICIPAL ALPR CONTRACT ({detail.contract.status.toUpperCase()})</Text>
                    <Text style={styles.dossierCivicTitle}>
                      {detail.contract.vendor}
                      {detail.contract.contract_value_usd ? ` · $${detail.contract.contract_value_usd.toLocaleString()}` : ''}
                      {detail.contract.annual_cost_usd ? ` (~$${detail.contract.annual_cost_usd.toLocaleString()}/yr)` : ''}
                    </Text>
                    <Text style={styles.policyText}>{detail.contract.notes}</Text>
                  </View>
                )}

                {detail.incidents && detail.incidents.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#ef444466' }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#f87171' }]}>DOCUMENTED MISUSE / AUDIT INCIDENTS</Text>
                    <View style={{ gap: 8 }}>
                      {detail.incidents.map(inc => (
                        <View key={inc.incident_key} style={styles.dossierCivicItem}>
                          <Text style={styles.dossierCivicTitle}>{inc.headline} ({inc.incident_date})</Text>
                          <Text style={styles.policyText}>{inc.summary}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                {detail.federal_awards && detail.federal_awards.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#4ade8055' }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#4ade80' }]}>FEDERAL GRANTS &amp; CONTRACTS (USASPENDING.GOV)</Text>
                    <View style={{ gap: 8 }}>
                      {detail.federal_awards.map(aw => (
                        <View key={aw.award_id} style={styles.dossierCivicItem}>
                          <Text style={styles.dossierCivicTitle}>
                            ${Math.round(aw.amount_usd).toLocaleString()} {aw.award_type.toUpperCase()} · {aw.awarding_agency}
                          </Text>
                          <Text style={styles.policyText}>{aw.description}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                {detail.foia_requests && detail.foia_requests.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#3b82f655' }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#93c5fd' }]}>FILED FOIA / PUBLIC RECORDS REQUESTS (MUCKROCK)</Text>
                    <View style={{ gap: 8 }}>
                      {detail.foia_requests.map(fr => (
                        <TouchableOpacity
                          key={fr.request_id}
                          style={styles.dossierCivicItem}
                          onPress={() => Linking.openURL(fr.foia_url)}
                        >
                          <Text style={styles.dossierCivicTitle}>
                            {fr.status === 'done' ? '✓ RELEASED · ' : `[${fr.status.toUpperCase()}] `}{fr.title} ↗
                          </Text>
                          <Text style={styles.policyText}>
                            Filed {fr.submitted_at || 'date unlisted'}
                            {fr.completed_at ? ` · Completed ${fr.completed_at}` : ''}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                )}

                {detail.court_cases && detail.court_cases.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#ef444455' }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#fca5a5' }]}>FEDERAL COURT DOCKETS (COURTLISTENER)</Text>
                    <View style={{ gap: 8 }}>
                      {detail.court_cases.map(cc => (
                        <TouchableOpacity
                          key={cc.case_key}
                          style={styles.dossierCivicItem}
                          onPress={() => Linking.openURL(cc.case_url)}
                        >
                          <Text style={styles.dossierCivicTitle}>{cc.case_name} ↗</Text>
                          <Text style={styles.policyText}>
                            {cc.court || 'Federal Court'}
                            {cc.docket_number ? ` · #${cc.docket_number}` : ''}
                            {cc.date_filed ? ` · ${cc.date_filed}` : ''}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                )}

                {/* Fusion Centers / Federal Agencies / Insurance Clearinghouses */}
                {(() => {
                  const eco = classifySharingPartners(detail.organizations_shared_with);
                  if (
                    eco.fusionCenters.length === 0 &&
                    eco.federalPartners.length === 0 &&
                    eco.insuranceAndState.length === 0
                  ) {
                    return null;
                  }
                  return (
                    <View style={[styles.policyBox, { borderColor: '#6366f155', gap: 8 }]}>
                      <Text style={[styles.sectionMiniTitle, { color: '#a5b4fc', marginBottom: 0 }]}>
                        NON-LOCAL INTELLIGENCE &amp; CLEARINGHOUSE REACH
                      </Text>
                      {eco.fusionCenters.length > 0 && (
                        <Text style={styles.policyText}>
                          🛰️ Fusion / HIDTA Centers ({eco.fusionCenters.length}): {eco.fusionCenters.slice(0, 6).join(' · ')}
                        </Text>
                      )}
                      {eco.federalPartners.length > 0 && (
                        <Text style={styles.policyText}>
                          🏛️ Federal Agencies ({eco.federalPartners.length}): {eco.federalPartners.slice(0, 8).join(' · ')}
                          {eco.federalPartners.length > 8 ? ` (+${eco.federalPartners.length - 8} more)` : ''}
                        </Text>
                      )}
                      {eco.insuranceAndState.length > 0 && (
                        <Text style={styles.policyText}>
                          🛡️ Insurance &amp; State Hubs ({eco.insuranceAndState.length}): {eco.insuranceAndState.slice(0, 6).join(' · ')}
                        </Text>
                      )}
                      <TouchableOpacity
                        style={{ alignSelf: 'flex-start', marginTop: 2 }}
                        onPress={() => {
                          setSelectedSlug('');
                          navigate('/lockdown');
                        }}
                      >
                        <Text style={{ color: '#4ade80', fontSize: 12, fontWeight: '700' }}>
                          🛡️ Opt Out of Commercial Data Brokers on /lockdown →
                        </Text>
                      </TouchableOpacity>
                    </View>
                  );
                })()}

                {/* Recorded Portal Disclosure History */}
                {detail.history && detail.history.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#38bdf855', gap: 6 }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#38bdf8', marginBottom: 0 }]}>
                      🕒 RECORDED PORTAL SNAPSHOT ARCHIVE ({detail.history.length})
                    </Text>
                    <Text style={[styles.policyText, { color: '#94a3b8', fontSize: 11.5 }]}>
                      Dated disclosures archived for historical incident / arrest verification:
                    </Text>
                    {detail.history.slice(0, 6).map((snap, idx) => (
                      <Text key={`${snap.snapshot_date}-${idx}`} style={styles.policyText}>
                        • {String(snap.snapshot_date).slice(0, 10)}: {snap.total_cameras ?? '—'} cam ·{' '}
                        {snap.data_retention ? `${snap.data_retention}d retention` : 'retention undisclosed'} ·{' '}
                        {snap.organization_count ?? '—'} partners · Search logs{' '}
                        {snap.public_search_audit ? 'Published' : 'HIDDEN'}
                      </Text>
                    ))}
                  </View>
                )}

                {detail.diffs && detail.diffs.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#f59e0b55', gap: 6 }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#fbbf24', marginBottom: 0 }]}>
                      📈 RECORDED POLICY &amp; SHARING CHANGES ({detail.diffs.length})
                    </Text>
                    {detail.diffs.slice(0, 8).map(df => (
                      <Text key={df.id} style={styles.policyText}>
                        • [{String(df.snapshot_date).slice(0, 10)}] {df.summary}
                      </Text>
                    ))}
                  </View>
                )}

                {detail.evidence_submissions && detail.evidence_submissions.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#10b98155', gap: 6 }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#4ade80', marginBottom: 0 }]}>
                      📂 RETURNED FOIA &amp; CASE OUTCOME VAULT ({detail.evidence_submissions.length})
                    </Text>
                    {detail.evidence_submissions.slice(0, 6).map(sub => (
                      <View key={sub.id} style={styles.dossierCivicItem}>
                        <Text style={styles.dossierCivicTitle}>
                          [{sub.record_type.replace(/_/g, ' ').toUpperCase()}] {sub.title}
                        </Text>
                        <Text style={styles.policyText}>{sub.outcome_summary}</Text>
                        {sub.source_url && (
                          <TouchableOpacity onPress={() => Linking.openURL(sub.source_url!)}>
                            <Text style={styles.sourceCiteText}>Linked Document ↗</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    ))}
                  </View>
                )}

                {detail.radar_events && detail.radar_events.length > 0 && (
                  <View style={[styles.policyBox, { borderColor: '#f59e0b55', gap: 6 }]}>
                    <Text style={[styles.sectionMiniTitle, { color: '#fbbf24', marginBottom: 0 }]}>
                      🏛️ COUNCIL VOTES &amp; CONTRACT RADAR ({detail.radar_events.length})
                    </Text>
                    {detail.radar_events.slice(0, 5).map(ev => (
                      <TouchableOpacity
                        key={ev.event_key}
                        style={styles.dossierCivicItem}
                        onPress={() => Linking.openURL(ev.source_url)}
                      >
                        <Text style={styles.dossierCivicTitle}>
                          [{ev.event_status.replace(/_/g, ' ').toUpperCase()}] {ev.title} ↗
                        </Text>
                        <Text style={styles.policyText}>
                          {ev.source_label}{ev.published_at ? ` · ${String(ev.published_at).slice(0, 10)}` : ''}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {/* Prohibited Uses */}
                {!!detail.prohibited_uses && (
                  <View style={styles.policyBox}>
                    <Text style={styles.sectionMiniTitle}>STATED PROHIBITED USES</Text>
                    <Text style={styles.policyText}>{detail.prohibited_uses}</Text>
                  </View>
                )}

                {/* Sharing Network Explorer */}
                <View style={styles.networkBox}>
                  <View style={styles.networkTabs}>
                    <TouchableOpacity
                      style={[styles.networkTab, partnerTab === 'shared' && styles.networkTabActive]}
                      onPress={() => setPartnerTab('shared')}
                    >
                      <Text
                        style={[
                          styles.networkTabText,
                          partnerTab === 'shared' && styles.networkTabTextActive,
                        ]}
                      >
                        Outgoing Shares ({detail.organization_count ?? detail.organizations_shared_with?.length ?? 0})
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.networkTab, partnerTab === 'received' && styles.networkTabActive]}
                      onPress={() => setPartnerTab('received')}
                    >
                      <Text
                        style={[
                          styles.networkTabText,
                          partnerTab === 'received' && styles.networkTabTextActive,
                        ]}
                      >
                        Receiving Feeds ({detail.receiving_organization_count ?? detail.organizations_received_from?.length ?? 0})
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <TextInput
                    style={styles.partnerSearchInput}
                    placeholder="Filter partner agencies by name or state..."
                    placeholderTextColor="#64748b"
                    value={partnerFilter}
                    onChangeText={setPartnerFilter}
                    autoCapitalize="none"
                  />

                  {activePartnersList.length === 0 ? (
                    <Text style={styles.noPartnersText}>
                      {partnerFilter
                        ? 'No matching partner agencies in this list.'
                        : 'No external partner agencies listed on this portal snapshot.'}
                    </Text>
                  ) : (
                    <View style={styles.partnerChipWrap}>
                      {activePartnersList.slice(0, 200).map((name, i) => (
                        <View key={`${name}-${i}`} style={styles.partnerChip}>
                          <Text style={styles.partnerChipText}>{name}</Text>
                        </View>
                      ))}
                      {activePartnersList.length > 200 && (
                        <Text style={styles.truncatedNote}>
                          Showing first 200 of {activePartnersList.length.toLocaleString()} agencies — filter above to narrow down.
                        </Text>
                      )}
                    </View>
                  )}
                </View>

                <Text style={styles.dossierMeta}>
                  Attribution: {detail.attribution || 'Eyes on Flock (CC BY-SA 4.0)'}
                  {detail.data_last_updated
                    ? ` · Portal data updated ${new Date(detail.data_last_updated).toLocaleDateString()}`
                    : ''}
                </Text>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0d0d1e' },

  scroll: { flex: 1 },
  content: {
    padding: 16,
    paddingBottom: 48,
    maxWidth: 1020,
    width: '100%',
    alignSelf: 'center',
  },

  hero: { marginBottom: 16 },
  statusPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#172554',
    borderColor: '#3b82f655',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 10,
  },
  statusPillText: { color: '#93c5fd', fontSize: 10.5, fontWeight: '700', letterSpacing: 0.4 },
  heroTitle: { color: '#f8fafc', fontSize: 26, fontWeight: '800', marginBottom: 6, lineHeight: 32 },
  heroSub: { color: '#94a3b8', fontSize: 14, lineHeight: 20, maxWidth: 740 },

  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  kpiCard: {
    flex: 1,
    minWidth: 150,
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#232346',
    borderRadius: 10,
    padding: 12,
  },
  kpiCardWarn: { borderColor: '#f59e0b44' },
  kpiValue: { color: '#f8fafc', fontSize: 22, fontWeight: '800' },
  kpiLabel: { color: '#94a3b8', fontSize: 11.5, marginTop: 2 },

  controlsCard: {
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#232346',
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    gap: 10,
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  searchInput: {
    flex: 1,
    minWidth: 220,
    backgroundColor: '#0b0b1a',
    borderWidth: 1,
    borderColor: '#2e2e57',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: '#f8fafc',
    fontSize: 13.5,
  },
  clearBtn: {
    backgroundColor: '#1e293b',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  clearBtnText: { color: '#cbd5e1', fontSize: 13, fontWeight: '700' },
  shareFilterBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  shareFilterBtnText: { color: '#e2e8f0', fontSize: 12.5, fontWeight: '600' },

  controlLabel: { color: '#64748b', fontSize: 10, fontWeight: '700', letterSpacing: 0.8, marginTop: 2 },
  pillRow: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  filterPill: {
    backgroundColor: '#0b0b1a',
    borderWidth: 1,
    borderColor: '#25254a',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  filterPillActive: { backgroundColor: '#1d4ed8', borderColor: '#3b82f6' },
  filterPillText: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  filterPillTextActive: { color: '#ffffff' },

  sortPill: {
    backgroundColor: '#0b0b1a',
    borderWidth: 1,
    borderColor: '#25254a',
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  sortPillActive: { backgroundColor: '#14532d', borderColor: '#4ade80' },
  sortPillText: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  sortPillTextActive: { color: '#4ade80', fontWeight: '700' },

  auditRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  auditPill: {
    backgroundColor: '#0b0b1a',
    borderWidth: 1,
    borderColor: '#25254a',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  auditPillActive: { backgroundColor: '#312e81', borderColor: '#6366f1' },
  auditPillText: { color: '#94a3b8', fontSize: 11.5, fontWeight: '600' },
  auditPillTextActive: { color: '#e0e7ff' },

  resultsBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  resultsText: { color: '#94a3b8', fontSize: 12 },
  resetFiltersText: { color: '#60a5fa', fontSize: 12, fontWeight: '600' },

  loadingBox: { paddingVertical: 48, alignItems: 'center', gap: 10 },
  loadingText: { color: '#94a3b8', fontSize: 13 },
  errorBox: {
    backgroundColor: '#7f1d1d33',
    borderWidth: 1,
    borderColor: '#ef444466',
    borderRadius: 10,
    padding: 16,
    alignItems: 'center',
    gap: 10,
  },
  errorText: { color: '#fca5a5', fontSize: 13 },
  retryBtn: {
    backgroundColor: '#ef4444',
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  retryBtnText: { color: '#ffffff', fontSize: 12.5, fontWeight: '700' },

  emptyBox: {
    backgroundColor: '#13132a',
    borderRadius: 10,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#232346',
  },
  emptyTitle: { color: '#f8fafc', fontSize: 15, fontWeight: '700', marginBottom: 4 },
  emptySub: { color: '#94a3b8', fontSize: 13 },

  list: { gap: 10 },
  agencyCard: {
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#232346',
    borderRadius: 10,
    padding: 14,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  cardTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 10,
  },
  cardTitleGroup: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  rankBadge: {
    backgroundColor: '#1e293b',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
    minWidth: 32,
    alignItems: 'center',
  },
  rankBadgeTop: { backgroundColor: '#f59e0b22', borderWidth: 1, borderColor: '#f59e0b66' },
  rankBadgeText: { color: '#94a3b8', fontSize: 11.5, fontWeight: '700' },
  rankBadgeTextTop: { color: '#fbbf24' },
  agencyName: { color: '#f8fafc', fontSize: 15.5, fontWeight: '700' },
  agencyLoc: { color: '#94a3b8', fontSize: 12, marginTop: 2 },
  auditBadge: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderWidth: 1,
  },
  auditBadgeWarn: { backgroundColor: '#451a0366', borderColor: '#f59e0b55' },
  auditBadgeOk: { backgroundColor: '#052e1666', borderColor: '#4ade8055' },
  auditBadgeText: { fontSize: 11, fontWeight: '700' },

  cardStatsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  cardStatCell: { flex: 1, minWidth: 120 },
  cardStatLabel: { color: '#64748b', fontSize: 10.5, marginBottom: 2 },
  cardStatValue: { color: '#e2e8f0', fontSize: 13.5, fontWeight: '700' },

  loadMoreBtn: {
    marginTop: 6,
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
  },
  loadMoreText: { color: '#f8fafc', fontSize: 13, fontWeight: '700' },

  footer: {
    marginTop: 28,
    paddingTop: 18,
    borderTopWidth: 1,
    borderTopColor: '#1f1f3a',
    gap: 12,
  },
  footerText: { color: '#64748b', fontSize: 12, lineHeight: 18 },
  footerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  footerBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  footerBtnText: { color: '#f8fafc', fontSize: 13, fontWeight: '700' },

  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(5, 5, 15, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#2e2e57',
    borderRadius: 14,
    width: '100%',
    maxWidth: 720,
    maxHeight: '90%',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#232346',
    backgroundColor: '#0f0f24',
  },
  modalEyebrow: { color: '#4ade80', fontSize: 10, fontWeight: '800', letterSpacing: 0.8, marginBottom: 4 },
  modalTitle: { color: '#f8fafc', fontSize: 19, fontWeight: '800' },
  modalSub: { color: '#94a3b8', fontSize: 12.5, marginTop: 3 },
  modalCloseBtn: {
    backgroundColor: '#1e293b',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  modalCloseText: { color: '#e2e8f0', fontSize: 14, fontWeight: '700' },

  modalLoading: { padding: 40, alignItems: 'center' },
  modalScroll: { maxHeight: '100%' },
  modalBody: { padding: 16, gap: 14 },

  modalActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modalPrimaryBtn: {
    backgroundColor: '#2563eb',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  modalPrimaryBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  modalSecondaryBtn: {
    backgroundColor: '#1e293b',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  modalSecondaryBtnText: { color: '#e2e8f0', fontSize: 13, fontWeight: '600' },

  detailGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  detailMetric: {
    flex: 1,
    minWidth: 140,
    backgroundColor: '#0b0b1a',
    borderWidth: 1,
    borderColor: '#232346',
    borderRadius: 8,
    padding: 10,
  },
  detailMetricLabel: { color: '#64748b', fontSize: 10.5, marginBottom: 3 },
  detailMetricVal: { color: '#f8fafc', fontSize: 14, fontWeight: '700' },

  policyBox: {
    backgroundColor: '#0b0b1a',
    borderWidth: 1,
    borderColor: '#232346',
    borderRadius: 8,
    padding: 12,
  },
  sectionMiniTitle: { color: '#64748b', fontSize: 10, fontWeight: '800', letterSpacing: 0.7, marginBottom: 6 },
  policyText: { color: '#cbd5e1', fontSize: 12.5, lineHeight: 18 },

  networkBox: {
    backgroundColor: '#0b0b1a',
    borderWidth: 1,
    borderColor: '#232346',
    borderRadius: 8,
    padding: 12,
    gap: 10,
  },
  networkTabs: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  networkTab: {
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#25254a',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  networkTabActive: { backgroundColor: '#1e3a8a', borderColor: '#3b82f6' },
  networkTabText: { color: '#94a3b8', fontSize: 12, fontWeight: '600' },
  networkTabTextActive: { color: '#ffffff' },
  partnerSearchInput: {
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#25254a',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    color: '#f8fafc',
    fontSize: 12.5,
  },
  noPartnersText: { color: '#64748b', fontSize: 12.5 },
  partnerChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  partnerChip: {
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#25254a',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  partnerChipText: { color: '#cbd5e1', fontSize: 11.5 },
  truncatedNote: { color: '#64748b', fontSize: 11.5, marginTop: 4, width: '100%' },
  dossierMeta: { color: '#64748b', fontSize: 11 },

  modeTabRow: { flexDirection: 'row', gap: 8, marginBottom: 14, flexWrap: 'wrap' },
  modeTabBtn: {
    flex: 1,
    minWidth: 180,
    backgroundColor: '#13132a',
    borderWidth: 1,
    borderColor: '#25254a',
    borderRadius: 10,
    paddingVertical: 11,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  modeTabBtnActive: { backgroundColor: '#1e3a8a', borderColor: '#3b82f6' },
  modeTabText: { color: '#94a3b8', fontSize: 13.5, fontWeight: '700' },
  modeTabTextActive: { color: '#ffffff' },

  civicSectionTitle: {
    color: '#64748b',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginTop: 6,
  },
  civicCardActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#1e293b',
  },
  civicActionLink: {
    backgroundColor: '#1e3a8a55',
    borderWidth: 1,
    borderColor: '#3b82f666',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  civicActionLinkText: { color: '#93c5fd', fontSize: 12, fontWeight: '700' },
  sourceCiteText: { color: '#64748b', fontSize: 11.5 },
  statuteBadge: { backgroundColor: '#172554', borderColor: '#3b82f666' },
  alertBadge: { backgroundColor: '#450a0a', borderColor: '#ef444466' },
  dossierCivicItem: {
    backgroundColor: '#13132a',
    borderRadius: 6,
    padding: 8,
    borderWidth: 1,
    borderColor: '#232346',
  },
  dossierCivicTitle: { color: '#f8fafc', fontSize: 12.5, fontWeight: '700', marginBottom: 3 },
});
