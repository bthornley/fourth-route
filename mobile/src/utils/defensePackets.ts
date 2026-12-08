export const STATE_RECORDS_LAWS: Record<string, string> = {
  CA: 'the California Public Records Act (Cal. Gov. Code § 7920.000 et seq.)',
  WA: 'the Washington Public Records Act (RCW 42.56)',
  OR: 'Oregon Public Records Law (ORS 192.311 et seq.)',
  TX: 'the Texas Public Information Act (Tex. Gov. Code Ch. 552)',
  IL: 'the Illinois Freedom of Information Act (5 ILCS 140)',
  FL: 'Florida Public Records Law (Fla. Stat. Ch. 119)',
  NY: 'the New York Freedom of Information Law (N.Y. Pub. Off. Law §§ 84–90)',
  CO: 'the Colorado Open Records Act (C.R.S. § 24-72-201 et seq.)',
  VA: 'the Virginia Freedom of Information Act (Va. Code § 2.2-3700 et seq.)',
  MI: 'the Michigan Freedom of Information Act (MCL 15.231 et seq.)',
  OH: 'the Ohio Public Records Act (R.C. § 149.43)',
  NC: 'the North Carolina Public Records Law (N.C.G.S. § 132-1 et seq.)',
  GA: 'the Georgia Open Records Act (O.C.G.A. § 50-18-70 et seq.)',
  AZ: 'Arizona Public Records Law (A.R.S. § 39-121 et seq.)',
  DC: 'the D.C. Freedom of Information Act (D.C. Code § 2-531 et seq.)',
  MD: 'the Maryland Public Information Act (Md. Code, Gen. Prov. § 4-101 et seq.)',
};

export interface TicketContestInput {
  city?: string | null;
  state?: string | null;
  agencyName?: string | null;
  operator?: string | null;
  vendor?: string | null;
  statute?: string | null;
  cameraCategory?: string | null;
  enforcementRule?: string | null;
  fineRange?: string | null;
  notes?: string | null;
  calibrationUrl?: string | null;
  rtorEnforcement?: boolean;
  lat?: number;
  lon?: number;
}

export function buildTicketContestPacket(info: TicketContestInput): string {
  const st = info.state || 'State';
  const law = STATE_RECORDS_LAWS[st] || `${st} public records law`;
  const agency = info.agencyName || info.operator || 'Issuing Municipal Transportation / Police Department';
  const vendor = info.vendor || 'Automated Enforcement Vendor';
  const isRedLight = info.cameraCategory === 'red_light' || info.rtorEnforcement;
  const loc = [
    info.notes,
    info.city && info.state ? `${info.city}, ${info.state}` : info.state,
    info.lat !== undefined && info.lon !== undefined ? `(${info.lat.toFixed(5)}, ${info.lon.toFixed(5)})` : null,
  ].filter(Boolean).join(' · ');

  const lines = [
    `AUTOMATED TRAFFIC ENFORCEMENT — CONTEST & DISCOVERY DEMAND PACKET`,
    `Generated via Fourth Route (fourthroute.org/portals?tab=enforcement)`,
    ``,
    `TO: Hearing Officer / Issuing Clerk & Public Records Officer — ${agency}`,
    `LOCATION: ${loc || 'Automated enforcement corridor'}`,
    `CAMERA TYPE: ${isRedLight ? 'Red-Light / Right-Turn-on-Red (RTOR)' : 'Automated Speed Safety Camera'}`,
    info.statute ? `GOVERNING STATUTE: ${info.statute}` : null,
    info.enforcementRule ? `TRIGGER RULE: ${info.enforcementRule}` : null,
    info.fineRange ? `STATUTED PENALTY: ${info.fineRange}` : null,
    ``,
    `PART I — MOTION / ADMINISTRATIVE CHALLENGE POINTS`,
    `Notice is hereby given that Contestant challenges the prima facie validity of this citation and demands strict proof of statutory and metrological compliance under ${law}:`,
    `1. Calibration & Verification Gap: ${info.calibrationUrl ? `Verify whether the specific sensor active at the time of capture appears with a current certificate on ${info.calibrationUrl}.` : `${agency} does not currently publish an open online sensor calibration log repository; Contestant demands individual radar/LiDAR/loop accuracy certificates prior to hearing.`}`,
    isRedLight
      ? `2. Signal Timing & Rolling-RTOR Threshold: Under intersection enforcement standards, Contestant demands signal controller yellow-change and all-red clearance timing verification, plus frame-by-frame timestamped telemetry proving entry after red onset or failure to reach a complete stop.`
      : `2. Speed Differential & Speed-Survey Basis: Strict proof of current Engineering & Traffic Survey (ETS) justifying the posted limit, plus dual-sensor speed verification at the exact capture timestamp.`,
    `3. Driver Identity & Constitutional Notice / Non-Bounty Rule: ${info.statute?.includes('AB 645') || st === 'CA' ? 'Under Cal. Veh. Code § 22425 (AB 645), vendor contingency/per-ticket compensation is unlawful, imaging must be restricted to rear plates, and citations are strictly civil (0 DMV points) with mandatory income-based reductions.' : `Demand executed vendor contract proving absence of unlawful per-citation contingency payments to ${vendor}.`}`,
    ``,
    `PART II — FORMAL PUBLIC RECORDS / DISCOVERY REQUEST (${law})`,
    `Please produce in native electronic format (PDF/CSV) prior to administrative adjudication:`,
    `• (A) 12-month radar, LiDAR, optical, and loop calibration/maintenance logs for this exact intersection/corridor.`,
    `• (B) Chain-of-custody attestation and reviewer verification logs for the citation review workflow handled with ${vendor}.`,
    isRedLight
      ? `• (C) Signal phase timing sheets (yellow-change, all-red intervals) and RTOR engineering justification studies.`
      : `• (C) Speed verification raw logs and confirmation that non-violation captures are purged (within 5 business days under CA AB 645) and siloed from police ALPR sharing federations.`,
    `• (D) Complete vendor Master Services Agreement, flat-fee invoices, and revenue/expenditure accounting.`,
  ];
  return lines.filter(l => l !== null).join('\n');
}

export interface Sb34AlertInput {
  agencyName: string;
  city?: string | null;
  state: string;
  organizationCount: number;
  outOfStateCount: number;
  federalCount: number;
  sampleOutOfState: string[];
  sampleFederal: string[];
  portalUrl?: string | null;
}

export function buildComplianceNoticeText(
  kind: 'sb34' | 'retention_overrun' | 'calibration_gap',
  payload: Record<string, any>,
): string {
  if (kind === 'sb34') {
    const outList = [...(payload.sample_out_of_state || []), ...(payload.sample_federal || [])].slice(0, 10);
    return [
      `To: California Attorney General (Privacy Unit) & City Attorney / Public Records Officer for ${payload.agency_name}`,
      `Subject: Statutory Compliance Notice — Suspected Out-of-State / Federal ALPR Sharing Under CA SB 34 (Cal. Civ. Code § 1798.90.55)`,
      ``,
      `Dear Counsel / Privacy Compliance Officer:`,
      ``,
      `Public transparency portal disclosures published for ${payload.agency_name} (${payload.portal_url || 'Flock Safety Transparency Portal'}) currently report sharing ALPR plate-read access with ${payload.organization_count || 0} outside agencies — including ${payload.out_of_state_count || 0} apparent out-of-state law enforcement agencies and ${payload.federal_count || 0} federal/fusion entities.`,
      ``,
      `Sample disclosed external partners flagged in Fourth Route's automated portal audit:`,
      outList.length ? outList.map((p: string) => `  • ${p}`).join('\n') : `  • (See full partner list on ${payload.portal_url || 'agency portal'})`,
      ``,
      `Under California Civil Code § 1798.90.55(b) (SB 34), a California public agency shall not sell, share, or transfer ALPR information except to another California public agency strictly as authorized by law — and is barred from sharing with out-of-state or federal entities.`,
      ``,
      `Pursuant to the California Public Records Act (Cal. Gov. Code § 7920.000 et seq.), please produce within 10 days:`,
      `1. Immediate audit and suspension confirmation of all out-of-state and federal lookup permissions in your ALPR vendor portal.`,
      `2. Complete CSV query logs covering all external lookups by non-California entities over the past 24 months.`,
      `3. Written legal determination explaining how existing MOUs comply with Cal. Civ. Code § 1798.90.55.`,
    ].join('\n');
  }

  if (kind === 'retention_overrun') {
    const law = STATE_RECORDS_LAWS[payload.state] || `${payload.state} public records law`;
    return [
      `To: Office of the Attorney General (${payload.state}) & City Clerk / Chief of Police, ${payload.agency_name}`,
      `Subject: Statutory ALPR Retention Overrun Notice (${payload.data_retention} Days Disclosed vs. ${payload.retention_cap_days}-Day Limit under ${payload.statute_or_vote})`,
      ``,
      `Transparency portal records for ${payload.agency_name} currently disclose a ${payload.data_retention}-day ALPR retention window (${payload.portal_url || 'portal listed in Fourth Route'}) — exceeding the ${payload.retention_cap_days}-day statutory retention ceiling established by ${payload.statute_or_vote}.`,
      ``,
      `Pursuant to ${law}, please confirm within 10 business days:`,
      `1. Automated purge settings configured in your ALPR vendor console confirming deletion at or below ${payload.retention_cap_days} days.`,
      `2. Records showing any stored plate reads retained beyond ${payload.retention_cap_days} days and confirmation of immediate purge.`,
    ].join('\n');
  }

  // calibration_gap
  return buildTicketContestPacket({
    city: payload.city,
    state: payload.state,
    agencyName: payload.agency_name,
    vendor: payload.vendor,
    statute: payload.statute,
    cameraCategory: payload.camera_type === 'red_light' ? 'red_light' : 'speed',
    calibrationUrl: payload.calibration_url,
  });
}

export function buildRetailOptOutText(brand: {
  brand_name: string;
  camera_count: number;
  vendors: string[];
  states_count: number;
}): string {
  return [
    `To: Chief Privacy Officer & General Counsel — ${brand.brand_name}`,
    `Subject: Notice of Warrantless Retail ALPR Surveillance Mapping & Request to Terminate Third-Party Law Enforcement Sharing`,
    ``,
    `Public community mapping indexed at Fourth Route (fourthroute.org/portals?tab=retail) documents at least ${brand.camera_count.toLocaleString()} Automated License Plate Reader (ALPR) cameras operating on ${brand.brand_name} properties across ${brand.states_count} state(s) (${brand.vendors.join(', ')}).`,
    ``,
    `Unlike municipal police cameras, corporate retail parking-lot cameras bypass public-records (FOIA) transparency portals, search audit logs, and city-council oversight — creating a FOIA-exempt dragnet over everyday shoppers.`,
    ``,
    `As a customer and privacy advocate, I request written confirmation of:`,
    `1. Whether ${brand.brand_name} grants automated or warrantless hotlist/lookup access to law enforcement agencies or data brokers.`,
    `2. Your customer vehicle-data retention period and clear on-site signage disclosures prior to lot entry.`,
    `3. Opt-out / deletion procedures under applicable state consumer privacy laws (e.g., CCPA/CPRA, VCDPA, CPA).`,
  ].join('\n');
}

export function buildEvidenceDiscoveryMemo(data: {
  label?: string;
  lat: number;
  lon: number;
  radius_m: number;
  summary: Record<string, number>;
  cameras: Array<Record<string, any>>;
  agencies: Array<Record<string, any>>;
  court_cases: Array<Record<string, any>>;
  incidents: Array<Record<string, any>>;
  foia_requests: Array<Record<string, any>>;
}): string {
  const s = data.summary || {};
  const lines = [
    `SURVEILLANCE & AUTOMATED CAMERA DISCOVERY MEMO`,
    `Location Queried: ${data.label || `${data.lat.toFixed(5)}, ${data.lon.toFixed(5)}`} (Radius: ${data.radius_m}m)`,
    `Generated via Fourth Route Discovery Lookup (fourthroute.org/evidence)`,
    ``,
    `SUMMARY METRICS:`,
    `• Total Mapped Cameras in Radius: ${s.total_cameras || 0} (ALPR: ${s.alpr_count || 0} · Speed: ${s.speed_count || 0} · Red-Light/RTOR: ${s.red_light_count || 0})`,
    `• FOIA-Exempt Private / Retail ALPRs: ${s.private_foia_exempt_count || 0}`,
    `• Linked Police Transparency Portals: ${s.agencies_count || 0} (${s.unaudited_portals_count || 0} hiding public search audit logs)`,
    `• Linked Federal Court Dockets: ${s.lawsuits_count || 0} · Documented Misuse Incidents: ${s.incidents_count || 0} · MuckRock FOIAs: ${s.foia_releases_count || 0}`,
    ``,
    `CLOSEST MAPPED CAMERAS (FOR SUBPOENA / BRADY / SUPPRESSION REVIEW):`,
    ...data.cameras.slice(0, 15).map((c, idx) =>
      `${idx + 1}. [${String(c.camera_category || 'alpr').toUpperCase()}] ${c.operator || 'Unknown Operator'} — ${Math.round(c.distance_m || 0)}m (${Math.round((c.distance_m || 0) * 3.28084)} ft)${c.lat != null && c.lon != null ? ` @ (${Number(c.lat).toFixed(5)}, ${Number(c.lon).toFixed(5)})` : ''}${c.is_private_foia_exempt ? ' [PRIVATE / FOIA-EXEMPT]' : ''}`
    ),
    ``,
    `AGENCY TRANSPARENCY & LEGAL CONTEXT:`,
    ...(data.agencies.length
      ? data.agencies.map(a =>
          `• ${a.agency_name} (${a.state}): Retention ${a.data_retention ? `${a.data_retention}d` : 'undisclosed'} · Search Audit: ${a.public_search_audit ? 'Public' : 'HIDDEN'} · Shared Partners: ${a.organization_count ?? 'Unknown'}${a.sb34_out_of_state_count ? ` · ⚠️ SB 34 Out-of-State Shares: ${a.sb34_out_of_state_count}` : ''}`
        )
      : [`• No municipal transparency portal linked — check private/retail camera owners above via civil subpoena.`]),
  ];

  if (data.court_cases.length) {
    lines.push(``, `RELEVANT COURTLISTENER DOCKETS:`);
    data.court_cases.slice(0, 5).forEach(cc => lines.push(`• ${cc.case_name} (${cc.court || ''}, ${cc.date_filed || ''}) — ${cc.case_url}`));
  }
  if (data.incidents.length) {
    lines.push(``, `DOCUMENTED MISUSE / AUDIT INCIDENTS:`);
    data.incidents.slice(0, 5).forEach(inc => lines.push(`• [${inc.incident_date}] ${inc.headline} (${inc.source_label})`));
  }
  if (data.foia_requests.length) {
    lines.push(``, `PRIOR MUCKROCK FOIA FILINGS:`);
    data.foia_requests.slice(0, 5).forEach(f => lines.push(`• [${f.status}] ${f.title} — ${f.foia_url}`));
  }

  lines.push(
    ``,
    `SUGGESTED DEFENSE / INVESTIGATIVE DEMANDS:`,
    `1. Demand preservation and production of all ALPR hotlist queries, case/reason codes, and third-party external agency lookups within this radius for the relevant timeframe.`,
    `2. Demand disclosure of whether any investigative lead originated from private/retail ALPR networks (${s.private_foia_exempt_count || 0} nearby) or warrantless cross-jurisdictional queries.`,
  );
  return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
