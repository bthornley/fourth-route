// API client — talks to the FastAPI backend
export const API_BASE = process.env.EXPO_PUBLIC_API_URL
  ?? 'https://fourth-route-production.up.railway.app';

export type CameraCategory = 'alpr' | 'speed' | 'red_light';

export interface Camera {
  id: number;
  lat: number;
  lon: number;
  source: string;
  camera_category?: CameraCategory;
  operator: string | null;
  direction: number | null;
  confidence: number;
  notes?: string | null;
  enforcement_rule?: string | null;
  fine_range?: string | null;
  retention_summary?: string | null;
  program_url?: string | null;
  status_label?: string | null;
  city?: string | null;
  state?: string | null;
}

export interface CameraOverviewCluster {
  lat: number;
  lon: number;
  count: number;
  alpr_count?: number;
  speed_count?: number;
  red_light_count?: number;
}

export async function fetchCameraOverview(): Promise<CameraOverviewCluster[]> {
  try {
    const res = await fetch(`${API_BASE}/cameras/overview`);
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export interface AgencyActionRecord {
  action_key: string;
  agency_slug?: string;
  jurisdiction_name: string;
  state: string;
  action_type: string;
  action_date: string;
  headline: string;
  summary: string;
  statute_or_vote?: string;
  retention_cap_days?: number;
  source_label: string;
  source_url: string;
}

export interface AgencyContractRecord {
  contract_key: string;
  agency_slug?: string;
  city: string;
  state: string;
  vendor: string;
  status: string;
  contract_value_usd?: number;
  annual_cost_usd?: number;
  camera_count?: number;
  end_or_vote_date?: string;
  notes: string;
  source_label: string;
  source_url: string;
}

export interface AgencyIncidentRecord {
  incident_key: string;
  agency_slug?: string;
  city?: string;
  county?: string;
  state: string;
  jurisdiction_name: string;
  category: string;
  incident_date: string;
  headline: string;
  summary: string;
  source_label: string;
  source_url: string;
}

export interface FederalAwardRecord {
  award_id: string;
  award_type: string;
  agency_slug?: string;
  city?: string;
  state?: string;
  awarding_agency: string;
  recipient_name: string;
  amount_usd: number;
  start_date?: string;
  description: string;
  source_url: string;
}

export interface AgencyFoiaRequestRecord {
  request_id: number;
  agency_slug?: string;
  agency_name: string;
  city?: string;
  state?: string;
  title: string;
  status: string;
  submitted_at?: string;
  completed_at?: string;
  foia_url: string;
}

export interface AgencyCourtCaseRecord {
  case_key: string;
  docket_id?: number;
  agency_slug?: string;
  city?: string;
  state?: string;
  case_name: string;
  court?: string;
  date_filed?: string;
  docket_number?: string;
  case_url: string;
  summary?: string;
}

export interface EnforcementProgramRecord {
  program_key: string;
  city: string;
  state: string;
  agency_name: string;
  camera_type: 'speed' | 'red_light' | 'speed_and_red_light';
  vendor: string;
  status: string;
  live_date?: string | null;
  camera_count?: number | null;
  statute?: string | null;
  trigger_threshold?: string | null;
  fine_structure?: string | null;
  contract_value_usd?: number | null;
  annual_cost_usd?: number | null;
  projected_gross_revenue_usd?: number | null;
  fee_model?: string | null;
  retention_rule?: string | null;
  rtor_enforcement: boolean;
  rtor_notes?: string | null;
  program_url: string;
  calibration_url?: string | null;
  impact_report_url?: string | null;
  summary: string;
}

export interface EnforcementHotspotRecord {
  hotspot_key: string;
  city: string;
  state: string;
  camera_type: 'speed' | 'red_light';
  intersection: string;
  lat?: number | null;
  lon?: number | null;
  citations_count?: number | null;
  period_label?: string | null;
  rtor_share_note?: string | null;
  source_label: string;
  source_url: string;
}

export interface EnforcementFeedResponse {
  summary: {
    programs_count: number;
    live_programs_count: number;
    speed_cameras_mapped: number;
    red_light_cameras_mapped: number;
    alpr_cameras_mapped: number;
    hotspots_count: number;
  };
  programs: EnforcementProgramRecord[];
  hotspots: EnforcementHotspotRecord[];
}

export interface CameraAgencyTransparency {
  camera_id: number;
  camera_category?: CameraCategory;
  statefp?: string;
  state?: string;
  place_name?: string;
  county_name?: string;
  jurisdiction_level?: string;
  jurisdiction_name?: string;
  operator?: string;
  owner_name?: string;
  owner_type?: string;
  agency_slug?: string;
  display_agency_name?: string;
  agency_type?: string;
  portal_url?: string;
  portal_cameras?: number;
  portal_searches_30d?: number;
  portal_retention_days?: number;
  portal_vehicles_captured_30d?: number;
  portal_hotlist_hits_30d?: number;
  portal_hotlist_hit_rate?: number;
  portal_sharing_partners_count?: number;
  portal_receiving_partners_count?: number;
  portal_sharing_partners?: string[];
  portal_prohibited_uses?: string;
  portal_public_search_audit?: boolean;
  portal_last_updated?: string;
  has_verified_portal: boolean;
  data_attribution: string;
  direction?: number | null;
  facing_direction?: string | null;
  confidence?: number | null;
  verified_at?: string | null;
  verification_count?: number;
  removal_votes?: number;
  last_verified_status?: string | null;
  notes?: string | null;
  enforcement_rule?: string | null;
  fine_range?: string | null;
  retention_summary?: string | null;
  program_url?: string | null;
  status_label?: string | null;
  enforcement_program?: EnforcementProgramRecord | null;
  actions?: AgencyActionRecord[];
  contract?: AgencyContractRecord | null;
  incidents?: AgencyIncidentRecord[];
  federal_awards?: FederalAwardRecord[];
  foia_requests?: AgencyFoiaRequestRecord[];
  court_cases?: AgencyCourtCaseRecord[];
  evidence_submissions?: EvidenceSubmissionRecord[];
}

export async function fetchCameraAgency(cameraId: number): Promise<CameraAgencyTransparency | null> {
  try {
    const res = await fetch(`${API_BASE}/cameras/${cameraId}/agency`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export interface RouteResult {
  status: 'avoided' | 'fallback';
  cameras_in_corridor: number;
  cameras_avoided: number;
  fallback: boolean;
  fallback_reason?: string;
  distance_miles: number;
  duration_seconds: number;
  route: ValhallaRoute;
  camera_locations: CameraLocation[];
}

export interface CompareResult {
  /** Cameras on the fastest route (verified against route geometry). */
  cameras_in_corridor: number;
  /** Cameras in the trip's bounding box (context only). */
  cameras_in_area?: number;
  detection_radius_m?: number;
  avoid_categories?: CameraCategory[];
  privacy_route: {
    distance_miles: number;
    duration_seconds: number;
    cameras_avoided: number;
    /** Cameras still on the privacy route (verified). */
    cameras_unavoidable?: number;
    cameras_on_route?: number;
    speed_on_route?: number;
    red_light_on_route?: number;
    route: ValhallaRoute;
  } | null;
  standard_route: {
    distance_miles: number;
    duration_seconds: number;
    cameras_on_route?: number;
    speed_on_route?: number;
    red_light_on_route?: number;
    route: ValhallaRoute;
  };
  overhead: {
    extra_seconds: number;
    extra_miles: number;
    pct_slower: number;
  } | null;
  camera_locations: CameraLocation[];
}

export interface CameraLocation {
  id?: number | null;
  lat: number;
  lon: number;
  operator: string | null;
  camera_category?: CameraCategory;
  enforcement_rule?: string | null;
  fine_range?: string | null;
  status_label?: string | null;
}

export interface ValhallaRoute {
  trip: {
    summary: { length: number; time: number };
    legs: Array<{ shape: string; maneuvers: Maneuver[] }>;
  };
}

export interface Maneuver {
  instruction: string;
  street_names?: string[];
  length: number;
  time: number;
  type: number;
}

// Decode Valhalla's encoded polyline (precision 6)
export function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    let b, shift = 0, result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0; result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lat / 1e6, lng / 1e6]);
  }
  return coords;
}

// Convert Valhalla route shape to GeoJSON LineString coordinates [lon, lat]
export function routeToGeoJSON(route: ValhallaRoute): [number, number][] {
  const leg = route.trip?.legs?.[0];
  if (!leg?.shape) return [];
  return decodePolyline(leg.shape).map(([lat, lon]) => [lon, lat]);
}

// Fetch with a hard timeout — prevents silent hangs when routing service is down
async function fetchWithTimeout(url: string, options: RequestInit, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      throw new Error('Routing request timed out. Please try again.');
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function routeError(body: any, status: number, fallback: string): Error {
  const detail = (body?.detail ?? '') as string;
  if (detail.includes('400') || status === 502 || status === 503) {
    return new Error(
      'Unable to calculate a driving route between those points right now (check that both addresses are near drivable U.S. roads and try again).'
    );
  }
  return new Error(detail || fallback);
}

export async function fetchPrivacyRoute(
  originLat: number, originLon: number,
  destLat: number, destLon: number,
  exclusionRadiusM = 40,
): Promise<RouteResult> {
  const res = await fetchWithTimeout(`${API_BASE}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin_lat: originLat, origin_lon: originLon,
      dest_lat: destLat, dest_lon: destLon,
      exclusion_radius_m: exclusionRadiusM, fallback: true,
    }),
  });
  if (!res.ok) throw routeError(await res.json().catch(() => ({})), res.status, `Route error: ${res.status}`);
  return res.json();
}

export async function fetchRouteComparison(
  originLat: number, originLon: number,
  destLat: number, destLon: number,
  exclusionRadiusM = 40,
  avoidCategories: CameraCategory[] = ['alpr'],
): Promise<CompareResult> {
  const res = await fetchWithTimeout(`${API_BASE}/route/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      origin_lat: originLat, origin_lon: originLon,
      dest_lat: destLat, dest_lon: destLon,
      exclusion_radius_m: exclusionRadiusM, fallback: true,
      use_highways: 0.0,
      avoid_categories: avoidCategories,
    }),
  });
  if (!res.ok) throw routeError(await res.json().catch(() => ({})), res.status, `Compare error: ${res.status}`);
  return res.json();
}

export async function fetchCamerasNearby(
  lat: number, lon: number, radiusM = 1000,
): Promise<Camera[]> {
  const res = await fetch(`${API_BASE}/cameras/nearby`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat, lon, radius_m: radiusM }),
  });
  if (!res.ok) throw new Error(`Camera fetch error: ${res.status}`);
  return res.json();
}

export async function reportCamera(
  lat: number, lon: number,
  operator?: string, notes?: string,
  placementType?: string, facingDirection?: string,
  cameraCategory: CameraCategory = 'alpr',
): Promise<{ id: number; status: string }> {
  const res = await fetch(`${API_BASE}/cameras/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lat,
      lon,
      camera_category: cameraCategory,
      operator,
      notes,
      placement_type: placementType,
      facing_direction: facingDirection,
    }),
  });
  if (!res.ok) throw new Error(`Report error: ${res.status}`);
  return res.json();
}

// ── Geocoding (proxied through our API) ──
// Address searches go to our API, which forwards them to Nominatim (OpenStreetMap).
// The browser never contacts Nominatim directly, so OSM never sees users' IPs or which
// user searched what. POST bodies keep addresses out of URL access logs.
// There is deliberately NO fallback to calling Nominatim directly if our API is down.

export async function geocodeSearch(q: string, viewbox?: string, signal?: AbortSignal): Promise<any[]> {
  const call = () => fetch(`${API_BASE}/geocode/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q, viewbox, limit: 5 }),
    signal,
  });
  let res = await call();
  if (res.status === 503) {
    // Our API shares one Nominatim allowance (1 req/s) across all users; retry once.
    await new Promise(r => setTimeout(r, 1100));
    if (signal?.aborted) return [];
    res = await call();
  }
  if (!res.ok) throw new Error(`Search failed: ${res.status}`);
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}

export async function reverseGeocode(lat: number, lon: number): Promise<any | null> {
  const res = await fetch(`${API_BASE}/geocode/reverse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat, lon }),
  });
  if (!res.ok) return null;
  return res.json();
}

// ── Transparency Portal Directory (/portals) ──

export type AgencySortKey =
  | 'cameras'
  | 'retention'
  | 'sharing'
  | 'receiving'
  | 'vehicles'
  | 'searches'
  | 'unaudited';

export type AgencyAuditFilter = 'all' | 'unaudited' | 'audited';

export interface AgencyPortalSummaryItem {
  slug: string;
  portal_url: string;
  agency_name: string;
  city?: string;
  county?: string;
  state: string;
  agency_type?: string;
  population?: number;
  total_cameras?: number;
  total_searches?: number;
  data_retention?: number;
  vehicles_captured?: number;
  hotlist_hits?: number;
  hotlist_hit_rate?: number;
  organization_count?: number;
  receiving_organization_count?: number;
  prohibited_uses?: string;
  public_search_audit?: boolean;
  data_last_updated?: string;
  attribution?: string;
}

export interface AgencyPortalSnapshot {
  snapshot_date: string;
  total_cameras?: number | null;
  data_retention?: number | null;
  organization_count?: number | null;
  receiving_organization_count?: number | null;
  public_search_audit?: boolean | null;
  total_searches?: number | null;
  vehicles_captured?: number | null;
  recorded_at?: string | null;
}

export interface AgencyPortalDiff {
  id: number;
  slug?: string;
  agency_name?: string;
  state?: string | null;
  snapshot_date: string;
  previous_snapshot_date?: string | null;
  change_type: string;
  severity: 'high' | 'medium' | 'info';
  summary: string;
  field_name?: string | null;
  old_value?: string | null;
  new_value?: string | null;
  delta_numeric?: number | null;
  detected_at?: string | null;
  portal_url?: string | null;
  portal_status?: string | null;
}

export interface AgencyPortalDetail extends AgencyPortalSummaryItem {
  organizations_shared_with?: string[];
  organizations_received_from?: string[];
  snapshot_date?: string;
  actions?: AgencyActionRecord[];
  contract?: AgencyContractRecord | null;
  incidents?: AgencyIncidentRecord[];
  federal_awards?: FederalAwardRecord[];
  foia_requests?: AgencyFoiaRequestRecord[];
  court_cases?: AgencyCourtCaseRecord[];
  history?: AgencyPortalSnapshot[];
  diffs?: AgencyPortalDiff[];
  evidence_submissions?: EvidenceSubmissionRecord[];
  radar_events?: MunicipalRadarEventRecord[];
}

export interface MunicipalRadarEventRecord {
  id: number;
  event_key: string;
  agency_slug?: string | null;
  city?: string | null;
  county?: string | null;
  state?: string | null;
  jurisdiction_name: string;
  vendor: string;
  event_status: 'pending_vote' | 'terminated' | 'paused' | 'approved';
  title: string;
  summary: string;
  published_at?: string | null;
  source_label: string;
  source_url: string;
  source_type: 'council_news' | 'documentcloud' | 'socrata';
}

export interface CivicFeedSummary {
  total_actions: number;
  contracts_tracked: number;
  terminated_or_switched: number;
  state_laws_count: number;
  incidents_count?: number;
  federal_awards_count?: number;
  foia_requests_count?: number;
  court_cases_count?: number;
  radar_events_count?: number;
  radar_pending_count?: number;
  radar_terminated_count?: number;
}

export interface CivicFeedResponse {
  summary: CivicFeedSummary;
  actions: AgencyActionRecord[];
  contracts: AgencyContractRecord[];
  incidents?: AgencyIncidentRecord[];
  federal_awards?: FederalAwardRecord[];
  foia_requests?: AgencyFoiaRequestRecord[];
  court_cases?: AgencyCourtCaseRecord[];
  evidence_submissions?: EvidenceSubmissionRecord[];
  radar_events?: MunicipalRadarEventRecord[];
}

export async function fetchCivicFeed(params: {
  state?: string;
  actionType?: string;
  status?: string;
} = {}): Promise<CivicFeedResponse> {
  const qs = new URLSearchParams();
  if (params.state) qs.set('state', params.state);
  if (params.actionType) qs.set('action_type', params.actionType);
  if (params.status) qs.set('status', params.status);
  const res = await fetch(`${API_BASE}/civic/feed?${qs.toString()}`);
  if (!res.ok) throw new Error(`Civic feed fetch failed (${res.status})`);
  return res.json();
}

export interface AgencyDirectorySummary {
  total_matching: number;
  states_count: number;
  total_cameras: number;
  unaudited_count: number;
  audited_count: number;
  max_retention_days: number;
  max_sharing_partners: number;
  max_vehicles_captured: number;
}

export interface AgencyStateCount {
  state: string;
  count: number;
}

export interface AgencyDirectoryResponse {
  total: number;
  showing?: number;
  summary?: AgencyDirectorySummary;
  states?: AgencyStateCount[];
  agencies: AgencyPortalSummaryItem[];
}

export async function fetchAgencies(params: {
  state?: string;
  q?: string;
  sort?: AgencySortKey;
  audit?: AgencyAuditFilter;
  limit?: number;
  offset?: number;
  includeStates?: boolean;
} = {}): Promise<AgencyDirectoryResponse> {
  const qs = new URLSearchParams();
  if (params.state) qs.set('state', params.state);
  if (params.q && params.q.trim()) qs.set('q', params.q.trim());
  if (params.sort) qs.set('sort', params.sort);
  if (params.audit && params.audit !== 'all') qs.set('audit', params.audit);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  if (params.includeStates) qs.set('include_states', 'true');

  const res = await fetch(`${API_BASE}/agencies?${qs.toString()}`);
  if (!res.ok) throw new Error(`Agencies fetch failed (${res.status})`);
  return res.json();
}

export async function fetchAgencyDetail(slug: string): Promise<AgencyPortalDetail | null> {
  try {
    const res = await fetch(`${API_BASE}/agencies/${encodeURIComponent(slug)}`);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function fetchEnforcementFeed(params: {
  state?: string;
  cameraType?: string;
} = {}): Promise<EnforcementFeedResponse> {
  const qs = new URLSearchParams();
  if (params.state) qs.set('state', params.state);
  if (params.cameraType) qs.set('camera_type', params.cameraType);
  const res = await fetch(`${API_BASE}/enforcement/feed?${qs.toString()}`);
  if (!res.ok) throw new Error(`Enforcement feed fetch failed (${res.status})`);
  return res.json();
}

export interface Sb34AlertItem {
  slug: string;
  agency_name: string;
  city?: string | null;
  county?: string | null;
  state: string;
  portal_url?: string | null;
  total_cameras?: number | null;
  data_retention?: number | null;
  organization_count: number;
  public_search_audit?: boolean | null;
  out_of_state_count: number;
  federal_count: number;
  sample_out_of_state: string[];
  sample_federal: string[];
  statute: string;
}

export interface RetentionOverrunItem {
  slug: string;
  agency_name: string;
  city?: string | null;
  county?: string | null;
  state: string;
  portal_url?: string | null;
  total_cameras?: number | null;
  data_retention: number;
  organization_count?: number | null;
  public_search_audit?: boolean | null;
  retention_cap_days: number;
  statute_or_vote: string;
  statute_headline: string;
}

export interface UnauditedHighReachItem {
  slug: string;
  agency_name: string;
  city?: string | null;
  county?: string | null;
  state: string;
  portal_url?: string | null;
  total_cameras?: number | null;
  data_retention?: number | null;
  organization_count?: number | null;
  vehicles_captured?: number | null;
  public_search_audit?: boolean | null;
}

export interface ComplianceFeedResponse {
  summary: {
    sb34_cross_border_count: number;
    retention_overruns_count: number;
    unaudited_high_reach_count: number;
    calibration_gaps_count: number;
  };
  sb34_alerts: Sb34AlertItem[];
  retention_overruns: RetentionOverrunItem[];
  unaudited_high_reach: UnauditedHighReachItem[];
  calibration_gaps: EnforcementProgramRecord[];
}

export async function fetchComplianceFeed(params: { state?: string } = {}): Promise<ComplianceFeedResponse> {
  const qs = new URLSearchParams();
  if (params.state) qs.set('state', params.state);
  const res = await fetch(`${API_BASE}/compliance/feed?${qs.toString()}`);
  if (!res.ok) throw new Error(`Compliance feed fetch failed (${res.status})`);
  return res.json();
}

export interface RetailBrandRecord {
  brand_key: string;
  brand_name: string;
  camera_count: number;
  vendors: string[];
  states_count: number;
  states: string[];
  top_cities: { city: string; count: number }[];
  samples: { id: number; lat: number; lon: number; city?: string | null; state?: string; operator?: string | null }[];
}

export interface RetailFeedResponse {
  summary: {
    total_private_cameras: number;
    brands_count: number;
    states_count: number;
    hoa_cameras_count: number;
  };
  brands: RetailBrandRecord[];
  by_state: { state: string; count: number }[];
}

export async function fetchRetailFeed(params: { state?: string; limit?: number } = {}): Promise<RetailFeedResponse> {
  const qs = new URLSearchParams();
  if (params.state) qs.set('state', params.state);
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`${API_BASE}/retail/feed?${qs.toString()}`);
  if (!res.ok) throw new Error(`Retail feed fetch failed (${res.status})`);
  return res.json();
}

export interface EvidenceCameraRecord {
  id: number;
  lat: number;
  lon: number;
  camera_category: CameraCategory;
  operator?: string | null;
  distance_m: number;
  direction?: number | null;
  enforcement_rule?: string | null;
  fine_range?: string | null;
  retention_summary?: string | null;
  status_label?: string | null;
  jurisdiction_name?: string | null;
  state?: string | null;
  city?: string | null;
  agency_slug?: string | null;
  display_agency_name?: string | null;
  portal_public_search_audit?: boolean | null;
  portal_retention_days?: number | null;
  is_private_foia_exempt: boolean;
}

export interface EvidenceAgencySummary {
  slug: string;
  agency_name: string;
  state?: string | null;
  city?: string | null;
  county?: string | null;
  portal_url?: string | null;
  data_retention?: number | null;
  public_search_audit?: boolean | null;
  organization_count?: number | null;
  sb34_out_of_state_count?: number;
  sb34_federal_count?: number;
}

export interface EvidenceLookupResponse {
  lat: number;
  lon: number;
  radius_m: number;
  summary: {
    total_cameras: number;
    alpr_count: number;
    speed_count: number;
    red_light_count: number;
    private_foia_exempt_count: number;
    agencies_count: number;
    unaudited_portals_count: number;
    lawsuits_count: number;
    incidents_count: number;
    foia_releases_count: number;
    contracts_count: number;
    evidence_submissions_count?: number;
  };
  cameras: EvidenceCameraRecord[];
  agencies: EvidenceAgencySummary[];
  enforcement_programs: EnforcementProgramRecord[];
  evidence_submissions?: EvidenceSubmissionRecord[];
  actions: AgencyActionRecord[];
  contracts: AgencyContractRecord[];
  incidents: AgencyIncidentRecord[];
  federal_awards: FederalAwardRecord[];
  foia_requests: AgencyFoiaRequestRecord[];
  court_cases: AgencyCourtCaseRecord[];
}

export async function lookupEvidence(lat: number, lon: number, radiusM = 800): Promise<EvidenceLookupResponse> {
  const res = await fetch(`${API_BASE}/evidence/lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat, lon, radius_m: radiusM }),
  });
  if (!res.ok) throw new Error(`Evidence lookup failed (${res.status})`);
  return res.json();
}

export interface ProInterestPayload {
  email: string;
  organization?: string;
  role_type?: string;
  request_kind: 'agency_alert' | 'corridor_alert' | 'state_alert' | 'pro_batch_api';
  target_slug?: string;
  target_label?: string;
  lat?: number;
  lon?: number;
  radius_m?: number;
  incident_date?: string;
  notes?: string;
}

export interface PortalChangesResponse {
  summary: {
    total_changes: number;
    high_severity: number;
    offline_portals: number;
    sharing_spikes: number;
    new_portals: number;
    latest_snapshot?: string | null;
  };
  changes: AgencyPortalDiff[];
}

export async function fetchPortalChanges(params: {
  state?: string;
  changeType?: string;
  severity?: string;
  limit?: number;
} = {}): Promise<PortalChangesResponse> {
  const qs = new URLSearchParams();
  if (params.state) qs.set('state', params.state);
  if (params.changeType) qs.set('change_type', params.changeType);
  if (params.severity) qs.set('severity', params.severity);
  if (params.limit) qs.set('limit', String(params.limit));
  const res = await fetch(`${API_BASE}/portals/changes?${qs.toString()}`);
  if (!res.ok) throw new Error(`Portal changes fetch failed (${res.status})`);
  return res.json();
}

export interface CameraVerifyResponse {
  status: 'recorded' | 'already_verified';
  camera_id: number;
  verification_count: number;
  removal_votes: number;
  last_verified_status?: string | null;
  confidence: number;
  direction?: number | null;
  facing_direction?: string | null;
  verified_at?: string | null;
  message: string;
}

export async function verifyCamera(
  cameraId: number,
  payload: { status: 'still_active' | 'removed' | 'blocked'; facing_direction?: string; mount_type?: string },
): Promise<CameraVerifyResponse> {
  const res = await fetch(`${API_BASE}/cameras/${cameraId}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.detail || `Verification failed (${res.status})`);
  }
  return res.json();
}

export interface EvidenceSubmissionRecord {
  id: number;
  camera_id?: number | null;
  agency_slug?: string | null;
  state?: string | null;
  city?: string | null;
  lat?: number | null;
  lon?: number | null;
  record_type: 'foia_response' | 'calibration_log' | 'ticket_dismissed' | 'signage_audit';
  title: string;
  outcome_summary: string;
  source_url?: string | null;
  created_at?: string;
}

export async function submitEvidenceRecord(payload: {
  camera_id?: number;
  agency_slug?: string;
  state?: string;
  city?: string;
  lat?: number;
  lon?: number;
  record_type: 'foia_response' | 'calibration_log' | 'ticket_dismissed' | 'signage_audit';
  title: string;
  outcome_summary: string;
  source_url?: string;
}): Promise<{ status: string; submission: EvidenceSubmissionRecord; message: string }> {
  const res = await fetch(`${API_BASE}/evidence/submissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.detail || `Submission failed (${res.status})`);
  }
  return res.json();
}

export interface MomentumHotspot {
  city: string;
  state: string;
  agency_slug?: string | null;
  agency_name: string;
  lat: number;
  lon: number;
  expansion_score: number;
  pushback_score: number;
  intensity: number;
  category: 'expansion' | 'pushback' | 'contested';
  diffs_count: number;
  radar_count: number;
  latest_radar_status?: string | null;
  foias_count: number;
  lawsuits_count: number;
  reasons: string[];
}

export interface MomentumHeatmapResponse {
  summary: {
    total: number;
    expansion: number;
    pushback: number;
    contested: number;
  };
  hotspots: MomentumHotspot[];
}

export async function fetchMomentumHeatmap(): Promise<MomentumHeatmapResponse> {
  const res = await fetch(`${API_BASE}/map/momentum`);
  if (!res.ok) throw new Error(`Momentum heatmap fetch failed (${res.status})`);
  return res.json();
}

export async function submitProInterest(
  payload: ProInterestPayload,
): Promise<{ id: number; status: string; message: string }> {
  const res = await fetch(`${API_BASE}/pro/interest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.detail || `Request failed (${res.status})`);
  }
  return res.json();
}
