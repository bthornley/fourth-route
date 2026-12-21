#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const seoRoutes = require('../src/config/seoRoutes.json');

const SITE = seoRoutes.siteUrl;
const API_BASE = (
  process.env.EXPO_PUBLIC_API_URL || 'https://fourth-route-production.up.railway.app'
).replace(/\/+$/, '');

const STATE_NAMES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'Washington, D.C.',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois',
  IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma',
  OR: 'Oregon', PA: 'Pennsylvania', PR: 'Puerto Rico', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas',
  UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming',
};

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeXml(val) {
  return escapeHtml(val);
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return 'Undisclosed';
  return Number(n).toLocaleString('en-US');
}

function replaceTag(html, regex, replacement) {
  return regex.test(html) ? html.replace(regex, replacement) : html;
}

function buildRouteShellHtml(baseHtml, routePath, meta) {
  const canonicalUrl = `${SITE}${routePath === '/' ? '/' : routePath}`;
  let out = baseHtml;
  out = replaceTag(out, /<title>[^<]*<\/title>/, `<title>${escapeHtml(meta.title)}</title>`);
  out = replaceTag(
    out,
    /<meta name="description" content="[^"]*">/,
    `<meta name="description" content="${escapeHtml(meta.description)}">`
  );
  out = replaceTag(
    out,
    /<link rel="canonical" href="[^"]*">/,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}">`
  );
  out = replaceTag(
    out,
    /<meta property="og:title" content="[^"]*">/,
    `<meta property="og:title" content="${escapeHtml(meta.title)}">`
  );
  out = replaceTag(
    out,
    /<meta property="og:description" content="[^"]*">/,
    `<meta property="og:description" content="${escapeHtml(meta.description)}">`
  );
  out = replaceTag(
    out,
    /<meta property="og:url" content="[^"]*">/,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}">`
  );
  out = replaceTag(
    out,
    /<meta name="twitter:title" content="[^"]*">/,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}">`
  );
  out = replaceTag(
    out,
    /<meta name="twitter:description" content="[^"]*">/,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}">`
  );
  return out;
}

function renderStaticPage({ title, description, canonicalPath, jsonLd, bodyHtml, activeNav }) {
  const canonicalUrl = `${SITE}${canonicalPath}`;
  const primaryLinks = [
    { href: '/portals', label: '📊 Portals', color: '#60a5fa', key: 'portals' },
    { href: '/portals?tab=compliance', label: '🚨 SB 34', color: '#fca5a5', key: 'sb34' },
    { href: '/evidence', label: '🔍 Evidence', color: '#c084fc', key: 'evidence' },
    { href: '/lockdown', label: '🛡️ Lockdown', color: '#4ade80', key: 'lockdown' },
  ];
  const secondaryLinks = [
    { href: '/agencies', label: 'Directory', key: 'agencies' },
    { href: '/guides', label: 'Guides', key: 'guides' },
    { href: '/about', label: 'About', key: 'about' },
    { href: '/privacy', label: 'Privacy', key: 'privacy' },
    { href: '/terms', label: 'Terms', key: 'terms' },
    { href: '/contact', label: 'Contact', key: 'contact' },
  ];
  const externalLinks = [
    { href: 'https://instagram.com/fourthroute', label: '📷 @fourthroute ↗' },
    { href: 'https://github.com/bthornley/fourth-route', label: 'GitHub ↗' },
  ];
  const secondaryActive = secondaryLinks.find(s => s.key === activeNav);
  const ldScripts = (Array.isArray(jsonLd) ? jsonLd : [jsonLd])
    .filter(Boolean)
    .map(item => `<script type="application/ld+json">${safeJsonLd(item)}</script>`)
    .join('\n  ');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
  <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Fourth Route">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${SITE}/og-image.png">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${SITE}/og-image.png">
  ${ldScripts}
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0d0d1e; color: #cbd5e1; line-height: 1.6;
    }
    a { color: #60a5fa; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .topbar-wrap {
      position: sticky; top: 0; z-index: 20;
      border-bottom: 1px solid #1e293b; background: #0e0f22; width: 100%;
    }
    .topbar-row {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 16px; gap: 12px;
    }
    .map-btn {
      display: inline-flex; align-items: center; min-height: 32px;
      padding: 6px 12px; border-radius: 999px; border: 1px solid #E8C97A66;
      background: #E8C97A14; color: #E8C97A; font-weight: 700; font-size: 13px;
      white-space: nowrap;
    }
    .map-btn:hover { text-decoration: none; background: #E8C97A22; }
    .desktop-nav {
      display: flex; align-items: center; justify-content: flex-end;
      flex: 1; flex-wrap: wrap; gap: 8px;
    }
    .nav-group { display: flex; align-items: center; gap: 6px; }
    .nav-divider { width: 1px; height: 18px; background: #262848; margin: 0 2px; }
    .pill {
      display: inline-flex; align-items: center; min-height: 30px;
      padding: 6px 10px; border-radius: 999px; border: 1px solid #262848;
      background: #13142a; font-size: 12.5px; font-weight: 700; white-space: nowrap;
    }
    .pill:hover { text-decoration: none; filter: brightness(1.1); }
    .sec-link {
      display: inline-flex; align-items: center; min-height: 30px;
      padding: 6px 8px; border-radius: 8px; color: #94a3b8;
      font-size: 12.5px; font-weight: 600; white-space: nowrap; border: 1px solid transparent;
    }
    .sec-link:hover { color: #e2e8f0; text-decoration: none; }
    .sec-link.active {
      background: #E8C97A18; border-color: #E8C97A66; color: #E8C97A; font-weight: 700;
    }
    .menu-btn {
      display: none; align-items: center; min-height: 32px;
      padding: 6px 12px; border-radius: 999px; border: 1px solid #262848;
      background: #13142a; color: #cbd5e1; font-size: 12.5px; font-weight: 700; cursor: pointer;
    }
    .menu-btn.active { border-color: #E8C97A66; background: #E8C97A14; color: #E8C97A; }
    .mobile-strip {
      display: none; overflow-x: auto; gap: 8px; padding: 0 16px 10px;
      -webkit-overflow-scrolling: touch; scrollbar-width: none;
    }
    .mobile-strip::-webkit-scrollbar { display: none; }
    .mobile-pill {
      display: inline-flex; align-items: center; min-height: 34px;
      padding: 7px 12px; border-radius: 999px; border: 1px solid #262848;
      background: #13142a; font-size: 12.5px; font-weight: 700; white-space: nowrap; flex-shrink: 0;
    }
    .mobile-drawer {
      display: none; flex-wrap: wrap; gap: 8px;
      padding: 4px 16px 12px; border-top: 1px solid #1e293b; background: #0b0c1b;
    }
    .mobile-drawer.open { display: flex; }
    .drawer-item {
      display: inline-flex; align-items: center; min-height: 34px;
      padding: 8px 12px; border-radius: 10px; border: 1px solid #262848;
      background: #13142a; color: #cbd5e1; font-size: 13px; font-weight: 600;
    }
    .drawer-item.active { background: #E8C97A18; border-color: #E8C97A66; color: #E8C97A; font-weight: 700; }
    @media (max-width: 859px) {
      .desktop-nav { display: none; }
      .menu-btn { display: inline-flex; }
      .mobile-strip { display: flex; }
    }
    .wrap { max-width: 960px; margin: 0 auto; padding: 28px 18px 64px; }
    .crumb { font-size: 12.5px; color: #94a3b8; margin-bottom: 12px; }
    h1 { color: #fff; font-size: clamp(24px, 4vw, 34px); line-height: 1.2; margin: 0 0 10px; }
    h2 { color: #fff; font-size: 20px; margin: 28px 0 12px; }
    h3 { color: #e2e8f0; font-size: 16px; margin: 20px 0 8px; }
    .lead { color: #94a3b8; font-size: 15px; margin: 0 0 20px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin: 18px 0; }
    .kpi { background: #13142a; border: 1px solid #262848; border-radius: 12px; padding: 14px; }
    .kpi-v { color: #fff; font-size: 22px; font-weight: 800; }
    .kpi-l { color: #94a3b8; font-size: 12px; margin-top: 2px; }
    .card { background: #13142a; border: 1px solid #262848; border-radius: 14px; padding: 18px; margin: 16px 0; }
    .alert { background: #2a1218; border: 1px solid #ef444466; border-radius: 12px; padding: 16px; margin: 16px 0; }
    .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 800; }
    .badge-ok { background: #14532d66; color: #86efac; border: 1px solid #22c55e66; }
    .badge-warn { background: #78350f66; color: #fde68a; border: 1px solid #f59e0b66; }
    .badge-red { background: #7f1d1d88; color: #fecaca; border: 1px solid #ef444488; }
    .cta-row { display: flex; flex-wrap: wrap; gap: 10px; margin: 18px 0; }
    .btn {
      display: inline-block; padding: 10px 16px; border-radius: 10px; font-weight: 700; font-size: 13.5px;
      border: 1px solid #334155; background: #1e293b; color: #f8fafc;
    }
    .btn-primary { background: #E8C97A; color: #0d0d1e; border-color: #E8C97A; }
    .btn-blue { background: #1e3a8a; color: #dbeafe; border-color: #3b82f6; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13.5px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #1e293b; }
    th { color: #94a3b8; font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.5px; }
    .footer {
      margin-top: 44px; padding-top: 20px; border-top: 1px solid #1e293b;
      color: #64748b; font-size: 12px; display: flex; flex-direction: column; gap: 6px;
    }
    .footer-links { display: flex; flex-wrap: wrap; gap: 12px; }
  </style>
  <script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments);};</script>
  <script defer src="/_vercel/insights/script.js"></script>
  <script defer src="/_vercel/speed-insights/script.js"></script>
</head>
<body>
  <header class="topbar-wrap">
    <div class="topbar-row">
      <a class="map-btn" href="/">← Map</a>
      <button id="fr-menu-btn" type="button" class="menu-btn${secondaryActive ? ' active' : ''}" aria-expanded="false">☰ ${secondaryActive ? escapeHtml(secondaryActive.label) : 'More'}</button>
      <nav class="desktop-nav" aria-label="Primary navigation">
        <div class="nav-group">
          ${primaryLinks
            .map(
              n =>
                `<a class="pill" href="${n.href}" style="color:${n.color};${activeNav === n.key ? `border-color:${n.color};background:${n.color}22;` : ''}">${n.label}</a>`
            )
            .join('')}
        </div>
        <div class="nav-divider"></div>
        <div class="nav-group">
          ${secondaryLinks
            .map(
              s =>
                `<a class="sec-link${activeNav === s.key ? ' active' : ''}" href="${s.href}">${s.label}</a>`
            )
            .join('')}
        </div>
      </nav>
    </div>
    <nav class="mobile-strip" aria-label="Tool shortcuts">
      ${primaryLinks
        .map(
          n =>
            `<a class="mobile-pill" href="${n.href}" style="color:${n.color};${activeNav === n.key ? `border-color:${n.color};background:${n.color}24;` : ''}">${n.label}</a>`
        )
        .join('')}
    </nav>
    <nav id="fr-drawer" class="mobile-drawer" aria-label="Site links">
      ${secondaryLinks
        .map(
          s =>
            `<a class="drawer-item${activeNav === s.key ? ' active' : ''}" href="${s.href}">${s.label}</a>`
        )
        .join('')}
      ${externalLinks
        .map(
          ext =>
            `<a class="drawer-item" href="${ext.href}" target="_blank" rel="noopener">${ext.label}</a>`
        )
        .join('')}
    </nav>
  </header>
  <script>
    (function(){
      var btn=document.getElementById('fr-menu-btn'), drw=document.getElementById('fr-drawer');
      if(!btn||!drw)return;
      var idle=${JSON.stringify(secondaryActive ? `☰ ${secondaryActive.label}` : '☰ More')};
      btn.addEventListener('click',function(){
        var open=drw.classList.toggle('open');
        btn.setAttribute('aria-expanded',String(open));
        btn.textContent=open?'✕ Close':idle;
      });
    })();
  </script>
  <main class="wrap">
    ${bodyHtml}
    <footer class="footer">
      <div><strong>Fourth Route</strong> — Open-source camera avoidance routing, surveillance audits, and legal discovery lookup (<a href="/terms">Informational reference only — not legal advice</a>).</div>
      <div>Data: OpenStreetMap (ODbL), <a href="https://eyesonflock.com" rel="noopener">Eyes on Flock (CC BY-SA 4.0)</a>, MuckRock, CourtListener &amp; municipal public records.</div>
      <div class="footer-links">
        <a href="/">Map</a>
        <a href="/portals">Portals Hub</a>
        <a href="/evidence">Evidence Lookup</a>
        <a href="/agencies">Agency Directory</a>
        <a href="/guides">Legal &amp; Ticket Guides</a>
        <a href="/lockdown">Lockdown</a>
        <a href="/about">About</a>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <a href="/contact">Contact</a>
      </div>
    </footer>
  </main>
</body>
</html>`;
}

async function fetchJson(endpoint) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(`${API_BASE}${endpoint}`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${endpoint}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function buildAgencyHtml(agency, sb34Map, retentionMap) {
  const stCode = (agency.state || '').toUpperCase();
  const stName = STATE_NAMES[stCode] || stCode;
  const loc = [agency.city, stCode].filter(Boolean).join(', ') || stCode;
  const retentionTxt = agency.data_retention ? `${agency.data_retention} days` : 'Undisclosed';
  const partnersTxt =
    agency.organization_count !== null && agency.organization_count !== undefined
      ? fmtNum(agency.organization_count)
      : 'Undisclosed';
  const auditPublic = agency.public_search_audit === true;
  const sb34 = sb34Map.get(agency.slug);
  const retOver = retentionMap.get(agency.slug);

  const title = `${agency.agency_name} (${loc}) ALPR Cameras, Retention & Sharing Audit — Fourth Route`;
  const description = `${agency.agency_name} Flock Safety transparency audit: ${fmtNum(agency.total_cameras)} cameras, ${retentionTxt} retention, ${partnersTxt} external law enforcement sharing partners, search logs ${auditPublic ? 'published' : 'hidden'}.`;

  const faqs = [
    {
      q: `How many ALPR cameras does ${agency.agency_name} operate?`,
      a: `Public transparency portal disclosures for ${agency.agency_name} report ${fmtNum(agency.total_cameras)} ALPR cameras (${fmtNum(agency.vehicles_captured)} 30-day vehicle captures, ${fmtNum(agency.total_searches)} 30-day officer searches).`,
    },
    {
      q: `How long does ${agency.agency_name} retain license plate data?`,
      a: agency.data_retention
        ? `${agency.agency_name} discloses a ${agency.data_retention}-day ALPR retention window.`
        : `${agency.agency_name} does not publicly disclose a specific retention period in the indexed portal record.`,
    },
    {
      q: `Does ${agency.agency_name} publish public search audit logs or share plate data?`,
      a: `${agency.agency_name} ${auditPublic ? 'publishes public search audit logs' : 'hides public search audit logs'} and reports sharing access with ${partnersTxt} external law enforcement agencies.`,
    },
  ];

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Dataset',
      name: `${agency.agency_name} ALPR Transparency Audit`,
      description,
      url: `${SITE}/agency/${agency.slug}`,
      license: 'https://creativecommons.org/licenses/by-sa/4.0/',
      spatialCoverage: { '@type': 'Place', name: `${loc}, United States` },
      creator: { '@type': 'Organization', name: 'Fourth Route', url: SITE },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map(f => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ];

  let flagHtml = '';
  if (sb34) {
    const samples = [...(sb34.sample_out_of_state || []), ...(sb34.sample_federal || [])]
      .slice(0, 8)
      .map(s => `<li>${escapeHtml(s)}</li>`)
      .join('');
    flagHtml += `
      <div class="alert">
        <span class="badge badge-red">CA SB 34 CROSS-BORDER SHARING FLAG</span>
        <h2 style="margin-top:10px;color:#fecaca;">Suspected Out-of-State / Federal Sharing Under Cal. Civ. Code § 1798.90.55</h2>
        <p>Disclosures report <strong>${fmtNum(sb34.out_of_state_count)} out-of-state</strong> and <strong>${fmtNum(sb34.federal_count)} federal/fusion</strong> external partners. California SB 34 restricts California public agencies from sharing ALPR reads outside California.</p>
        ${samples ? `<p style="margin-bottom:6px;">Sample disclosed partners:</p><ul>${samples}</ul>` : ''}
      </div>`;
  }
  if (retOver) {
    flagHtml += `
      <div class="alert">
        <span class="badge badge-warn">STATUTORY RETENTION OVERRUN</span>
        <h2 style="margin-top:10px;color:#fde68a;">Discloses ${retOver.data_retention} Days vs. ${retOver.retention_cap_days}-Day Limit</h2>
        <p>Exceeds the ${retOver.retention_cap_days}-day ceiling under <strong>${escapeHtml(retOver.statute_or_vote)}</strong> (${escapeHtml(retOver.statute_headline)}).</p>
      </div>`;
  }

  const bodyHtml = `
    <div class="crumb">
      <a href="/agencies">All States</a> &rsaquo;
      <a href="/agencies/${stCode.toLowerCase()}">${escapeHtml(stName)} (${stCode})</a> &rsaquo;
      <span>${escapeHtml(agency.agency_name)}</span>
    </div>
    <h1>${escapeHtml(agency.agency_name)} — ALPR Transparency &amp; Retention Audit</h1>
    <p class="lead">${escapeHtml(loc)}${agency.county ? ` · ${escapeHtml(agency.county)} County` : ''}${agency.population ? ` · Pop. ${fmtNum(agency.population)}` : ''}</p>
    <div>
      ${
        auditPublic
          ? '<span class="badge badge-ok">PUBLIC SEARCH AUDIT: PUBLISHED</span>'
          : '<span class="badge badge-warn">PUBLIC SEARCH AUDIT: HIDDEN</span>'
      }
    </div>

    <div class="kpis">
      <div class="kpi"><div class="kpi-v">${fmtNum(agency.total_cameras)}</div><div class="kpi-l">Reported Cameras</div></div>
      <div class="kpi"><div class="kpi-v">${escapeHtml(retentionTxt)}</div><div class="kpi-l">Data Retention</div></div>
      <div class="kpi"><div class="kpi-v">${escapeHtml(partnersTxt)}</div><div class="kpi-l">Outside Agencies Shared</div></div>
      <div class="kpi"><div class="kpi-v">${fmtNum(agency.vehicles_captured)}</div><div class="kpi-l">30-Day Vehicles Logged</div></div>
      <div class="kpi"><div class="kpi-v">${fmtNum(agency.total_searches)}</div><div class="kpi-l">30-Day Officer Searches</div></div>
    </div>

    ${flagHtml}

    <div class="cta-row">
      <a class="btn btn-primary" href="/portals?agency=${encodeURIComponent(agency.slug)}">Inspect Full Sharing List &amp; Generate FOIA →</a>
      <a class="btn btn-blue" href="/evidence">Lookup Nearby Cameras &amp; Brady Memo →</a>
      ${agency.portal_url ? `<a class="btn" href="${escapeHtml(agency.portal_url)}" target="_blank" rel="nofollow noopener">Official Transparency Portal ↗</a>` : ''}
    </div>

    <div class="card">
      <h2 style="margin-top:0;">Public Records &amp; Discovery Overview</h2>
      <p>Fourth Route indexes public automated license plate reader (ALPR) disclosures for <strong>${escapeHtml(agency.agency_name)}</strong> aggregated by Eyes on Flock (CC BY-SA 4.0). Defense counsel, civil-rights researchers, and local residents can use the interactive dossier to review disclosed external agency sharing lists, generate a state-law public records / FOIA template, or audit nearby camera poles on the <a href="/evidence">Evidence Lookup</a> page.</p>
      <table>
        <tbody>
          <tr><th>Jurisdiction</th><td>${escapeHtml(loc)}</td></tr>
          <tr><th>Agency Type</th><td>${escapeHtml(agency.agency_type || 'Law Enforcement')}</td></tr>
          <tr><th>Receiving Agencies</th><td>${agency.receiving_organization_count !== null && agency.receiving_organization_count !== undefined ? fmtNum(agency.receiving_organization_count) : 'Undisclosed'}</td></tr>
          <tr><th>Hotlist Hit Rate</th><td>${agency.hotlist_hit_rate !== null && agency.hotlist_hit_rate !== undefined ? `${agency.hotlist_hit_rate}%` : 'Undisclosed'}</td></tr>
          <tr><th>Prohibited Uses</th><td>${escapeHtml(agency.prohibited_uses || 'Not specified in portal summary')}</td></tr>
          <tr><th>Last Updated</th><td>${escapeHtml(agency.data_last_updated ? String(agency.data_last_updated).slice(0, 10) : 'Synced weekly')}</td></tr>
        </tbody>
      </table>
    </div>

    <div class="card">
      <h2 style="margin-top:0;">Frequently Asked Questions</h2>
      ${faqs
        .map(
          f => `<h3>${escapeHtml(f.q)}</h3><p style="margin-top:0;">${escapeHtml(f.a)}</p>`
        )
        .join('')}
    </div>
  `;

  return {
    canonicalUrl: `${SITE}/agency/${agency.slug}`,
    html: renderStaticPage({
      title,
      description,
      canonicalPath: `/agency/${agency.slug}`,
      jsonLd,
      bodyHtml,
      activeNav: 'agencies',
    }),
  };
}

function buildStateDirectoryHtml(stCode, stateAgencies, enfPrograms) {
  const stName = STATE_NAMES[stCode] || stCode;
  const hiddenCount = stateAgencies.filter(a => a.public_search_audit === false).length;
  const totalCams = stateAgencies.reduce((acc, a) => acc + (Number(a.total_cameras) || 0), 0);
  const title = `${stName} (${stCode}) Police ALPR Transparency Portals & Camera Audits — Fourth Route`;
  const description = `Directory of ${stateAgencies.length} audited police and sheriff ALPR transparency portals in ${stName} (${fmtNum(totalCams)} reported cameras, ${hiddenCount} hiding public search audit logs).`;

  const rowsHtml = stateAgencies
    .sort((a, b) => (Number(b.organization_count) || 0) - (Number(a.organization_count) || 0))
    .map(a => {
      const loc = [a.city, a.county ? `${a.county} County` : null].filter(Boolean).join(' · ') || stCode;
      return `<tr>
        <td><a href="/agency/${encodeURIComponent(a.slug)}"><strong>${escapeHtml(a.agency_name)}</strong></a><div style="font-size:12px;color:#94a3b8;">${escapeHtml(loc)}</div></td>
        <td>${fmtNum(a.total_cameras)}</td>
        <td>${a.data_retention ? `${a.data_retention}d` : '—'}</td>
        <td>${a.organization_count !== null && a.organization_count !== undefined ? fmtNum(a.organization_count) : '—'}</td>
        <td>${a.public_search_audit === true ? '<span class="badge badge-ok">Published</span>' : '<span class="badge badge-warn">Hidden</span>'}</td>
      </tr>`;
    })
    .join('');

  const stateEnf = enfPrograms.filter(p => (p.state || '').toUpperCase() === stCode);
  const enfSection = stateEnf.length
    ? `<div class="card"><h2 style="margin-top:0;">Tracked Automated Speed &amp; Red-Light Programs in ${escapeHtml(stName)}</h2><ul>${stateEnf
        .map(
          p =>
            `<li><strong>${escapeHtml(p.city)} (${escapeHtml(p.camera_type)})</strong> — ${escapeHtml(p.agency_name)}${p.statute ? ` · ${escapeHtml(p.statute)}` : ''}${p.fine_structure ? ` · ${escapeHtml(p.fine_structure)}` : ''}</li>`
        )
        .join('')}</ul><a href="/portals?tab=enforcement">Open Enforcement &amp; Ticket Contest Hub →</a></div>`
    : '';

  const bodyHtml = `
    <div class="crumb"><a href="/agencies">All States</a> &rsaquo; <span>${escapeHtml(stName)} (${stCode})</span></div>
    <h1>${escapeHtml(stName)} (${stCode}) Police ALPR Transparency Portals</h1>
    <p class="lead">Audited retention windows, search-log visibility, and outside law enforcement data-sharing networks across ${stateAgencies.length} agencies in ${escapeHtml(stName)}.</p>
    <div class="kpis">
      <div class="kpi"><div class="kpi-v">${stateAgencies.length}</div><div class="kpi-l">Audited Portals</div></div>
      <div class="kpi"><div class="kpi-v">${fmtNum(totalCams)}</div><div class="kpi-l">Reported Cameras</div></div>
      <div class="kpi"><div class="kpi-v">${hiddenCount}</div><div class="kpi-l">Hiding Search Logs</div></div>
    </div>
    <div class="cta-row">
      <a class="btn btn-primary" href="/portals?state=${stCode}">Filter ${stCode} in Interactive Portals Hub →</a>
      <a class="btn btn-blue" href="/evidence">Lookup ${stCode} Intersection &amp; Brady Memo →</a>
    </div>
    ${enfSection}
    <div class="card" style="overflow-x:auto;">
      <h2 style="margin-top:0;">${escapeHtml(stName)} Agency Leaderboard</h2>
      <table>
        <thead>
          <tr><th>Agency</th><th>Cameras</th><th>Retention</th><th>External Shares</th><th>Search Logs</th></tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;

  return {
    canonicalUrl: `${SITE}/agencies/${stCode.toLowerCase()}`,
    html: renderStaticPage({
      title,
      description,
      canonicalPath: `/agencies/${stCode.toLowerCase()}`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: title,
        description,
        url: `${SITE}/agencies/${stCode.toLowerCase()}`,
      },
      bodyHtml,
      activeNav: 'agencies',
    }),
  };
}

function buildAgenciesIndexHtml(statesSummary, agenciesSummary) {
  const title = 'Police & Sheriff ALPR Transparency Portal Directory (All 45 Reporting States) — Fourth Route';
  const description = `Browse ${fmtNum(agenciesSummary.total_matching)} audited law enforcement ALPR transparency portals across ${statesSummary.length} states, including retention limits, external sharing networks, and hidden search-log counts.`;

  const cards = statesSummary
    .map(s => {
      const st = s.state.toUpperCase();
      const name = STATE_NAMES[st] || st;
      return `<a class="card" style="margin:0;display:block;" href="/agencies/${st.toLowerCase()}">
        <div style="color:#fff;font-weight:800;font-size:16px;">${escapeHtml(name)} (${st})</div>
        <div style="color:#94a3b8;font-size:13px;margin-top:4px;">${s.count} transparency portal${s.count === 1 ? '' : 's'} →</div>
      </a>`;
    })
    .join('');

  const bodyHtml = `
    <h1>Police ALPR Transparency Portal Directory</h1>
    <p class="lead">Browse all ${fmtNum(agenciesSummary.total_matching)} law enforcement transparency portals indexed from Eyes on Flock (CC BY-SA 4.0) across ${statesSummary.length} states.</p>
    <div class="kpis">
      <div class="kpi"><div class="kpi-v">${fmtNum(agenciesSummary.total_matching)}</div><div class="kpi-l">Indexed Portals</div></div>
      <div class="kpi"><div class="kpi-v">${fmtNum(agenciesSummary.total_cameras)}</div><div class="kpi-l">Reported Cameras</div></div>
      <div class="kpi"><div class="kpi-v">${fmtNum(agenciesSummary.unaudited_count)}</div><div class="kpi-l">Hiding Search Logs</div></div>
      <div class="kpi"><div class="kpi-v">${agenciesSummary.max_retention_days || 1095}d</div><div class="kpi-l">Max Retention Window</div></div>
    </div>
    <div class="cta-row">
      <a class="btn btn-primary" href="/portals">Open Interactive Portals &amp; SB 34 Hub →</a>
      <a class="btn btn-blue" href="/evidence">Run Address / Intersection Discovery →</a>
    </div>
    <h2>Browse by State</h2>
    <div class="grid">${cards}</div>
  `;

  return renderStaticPage({
    title,
    description,
    canonicalPath: '/agencies',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: title,
      description,
      url: `${SITE}/agencies`,
    },
    bodyHtml,
    activeNav: 'agencies',
  });
}

function buildGuides({ agenciesSummary, complianceSummary, enforcementSummary, retailFeed }) {
  const retailCount = retailFeed?.summary?.total_private_cameras || 0;
  const retailBrands = (retailFeed?.brands || []).slice(0, 6);
  const guides = [
    {
      slug: 'subpoena-alpr-records',
      title: 'How to Audit & Subpoena Police ALPR Camera Data (Brady Discovery Guide) — Fourth Route',
      h1: 'How to Audit & Subpoena Police ALPR Camera Data for Criminal Defense',
      description: `Practical guide for public defenders and defense attorneys to locate nearby ALPR poles, identify hidden police search logs (${fmtNum(agenciesSummary.unaudited_count)} portals), cross-check CourtListener dockets, and draft Brady discovery demands.`,
      body: `
        <p class="lead">Automated License Plate Readers (ALPRs) capture vehicle locations continuously — yet ${fmtNum(agenciesSummary.unaudited_count)} of ${fmtNum(agenciesSummary.total_matching)} audited police transparency portals currently hide their public search audit logs.</p>
        <div class="card">
          <h2 style="margin-top:0;">4 Steps to Prepare an ALPR Subpoena or Brady Motion</h2>
          <ol>
            <li><strong>Map Every Sensor Near the Stop or Arrest Corridor:</strong> Run the exact intersection in <a href="/evidence">Fourth Route Evidence Lookup</a> to inventory municipal ALPRs, speed/red-light cameras, and private retail lot sensors within 400m to 2 miles.</li>
            <li><strong>Identify Operating Agencies &amp; Sharing Networks:</strong> Check whether the local department publishes retention caps, third-party agency sharing lists, or out-of-state lookups in our <a href="/agencies">Agency Directory</a>.</li>
            <li><strong>Preserve Search Reason Codes &amp; Hotlist Queries:</strong> Demand native CSV audit logs covering officer queries, case numbers, and external agency lookups prior to the stop, since typical retention windows purge at 30 days.</li>
            <li><strong>Account for Private / FOIA-Exempt Retail Networks:</strong> Commercial parking-lot cameras bypass public-records acts and may require third-party civil subpoenas to the retailer or ALPR vendor.</li>
          </ol>
          <div class="cta-row">
            <a class="btn btn-primary" href="/evidence">Run Free Intersection Discovery Memo →</a>
            <a class="btn btn-blue" href="/portals">Search 1,528 Agency Portals →</a>
          </div>
        </div>`,
    },
    {
      slug: 'contest-speed-red-light-camera-ticket',
      title: 'How to Contest Automated Speed & Red-Light (RTOR) Camera Tickets — Fourth Route',
      h1: 'Contesting Automated Speed & Red-Light / Right-Turn-on-Red Camera Tickets',
      description: `Check mapped speed and red-light camera corridors, statutory trigger rules (e.g., California AB 645), sensor calibration logs, and generate FOIA discovery packets.`,
      body: `
        <p class="lead">Fourth Route tracks ${fmtNum(enforcementSummary?.programs_count || 0)} automated enforcement programs and ${fmtNum((enforcementSummary?.speed_cameras_mapped || 0) + (enforcementSummary?.red_light_cameras_mapped || 0))} speed &amp; red-light camera sensors across major U.S. cities.</p>
        <div class="card">
          <h2 style="margin-top:0;">Key Statutory &amp; Metrology Checks Before Paying a Camera Citation</h2>
          <ul>
            <li><strong>Sensor Calibration Logs:</strong> Demand the exact radar, LiDAR, or loop accuracy certificate for the lane and date of capture.</li>
            <li><strong>Yellow-Change &amp; All-Red Signal Timing (RTOR):</strong> Verify engineering signal phase sheets and frame-by-frame entry timestamps for Right-Turn-on-Red citations.</li>
            <li><strong>Civil-Penalty &amp; Fee Caps:</strong> Under laws like California AB 645 (Cal. Veh. Code § 22425), speed camera citations are civil (zero DMV points), bar contingency per-ticket vendor bounties, and require low-income fee reductions.</li>
          </ul>
          <div class="cta-row">
            <a class="btn btn-primary" href="/portals?tab=enforcement">Open Enforcement &amp; Ticket Contest Hub →</a>
            <a class="btn btn-blue" href="/evidence">Verify Camera Coordinates →</a>
          </div>
        </div>`,
    },
    {
      slug: 'california-sb34-alpr-sharing',
      title: 'California SB 34 (Cal. Civ. Code § 1798.90.55) ALPR Sharing Compliance Audits — Fourth Route',
      h1: 'California SB 34: Out-of-State & Federal ALPR Sharing Restrictions',
      description: `Inspect California police departments flagged for out-of-state or federal ALPR data sharing under SB 34 and generate CPRA public records compliance notices.`,
      body: `
        <p class="lead">Under California Civil Code § 1798.90.55(b) (SB 34), California public agencies may not sell, share, or transfer automated license plate reader data to out-of-state law enforcement agencies or federal entities.</p>
        <div class="card">
          <h2 style="margin-top:0;">Live Statutory Compliance Scanner</h2>
          <p>Fourth Route currently tracks <strong>${fmtNum(complianceSummary?.sb34_cross_border_count || 0)} active CA SB 34 cross-border sharing flags</strong> alongside <strong>${fmtNum(complianceSummary?.retention_overruns_count || 0)} state retention-cap overruns</strong> (such as Washington’s 21-day limit under SB 6002).</p>
          <div class="cta-row">
            <a class="btn btn-primary" href="/portals?tab=compliance">View Live SB 34 Compliance Alerts →</a>
            <a class="btn btn-blue" href="/agencies/ca">Browse All California Portals →</a>
          </div>
        </div>`,
    },
    {
      slug: 'retail-parking-lot-alpr-tracking',
      title: 'FOIA-Exempt Retail Parking Lot ALPR Surveillance Grid — Fourth Route',
      h1: 'The FOIA-Exempt Retail Parking-Lot ALPR Shadow Grid',
      description: `Explore ${fmtNum(retailCount)} private & retail ALPR cameras operating outside municipal transparency portals and generate corporate privacy opt-out requests.`,
      body: `
        <p class="lead">Unlike city police cameras, private corporate parking-lot cameras (${fmtNum(retailCount)} mapped across ${fmtNum(retailFeed?.summary?.states_count || 0)} states) bypass state FOIA laws, municipal oversight, and public search-log audits.</p>
        <div class="card">
          <h2 style="margin-top:0;">Top Indexed Commercial &amp; Retail Grids</h2>
          <ul>${retailBrands
            .map(
              b =>
                `<li><strong>${escapeHtml(b.brand_name)}</strong> — ${fmtNum(b.camera_count)} mapped cameras across ${b.states_count} state(s) (${escapeHtml((b.vendors || []).join(', '))})</li>`
            )
            .join('')}</ul>
          <div class="cta-row">
            <a class="btn btn-primary" href="/portals?tab=retail">Explore Retail Shadow Grid &amp; Opt-Out Templates →</a>
            <a class="btn btn-blue" href="/evidence">Check Your Local Shopping Center →</a>
          </div>
        </div>`,
    },
  ];

  const guideOutputs = guides.map(g => {
    const html = renderStaticPage({
      title: g.title,
      description: g.description,
      canonicalPath: `/guides/${g.slug}`,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: g.h1,
        description: g.description,
        url: `${SITE}/guides/${g.slug}`,
        publisher: { '@type': 'Organization', name: 'Fourth Route', url: SITE },
      },
      bodyHtml: `<div class="crumb"><a href="/guides">Guides</a> &rsaquo; <span>${escapeHtml(g.h1)}</span></div><h1>${escapeHtml(g.h1)}</h1>${g.body}`,
      activeNav: 'guides',
    });
    return { slug: g.slug, url: `${SITE}/guides/${g.slug}`, html };
  });

  const indexHtml = renderStaticPage({
    title: 'ALPR Discovery, Ticket Contest & Surveillance Law Guides — Fourth Route',
    description:
      'Practical public-records, criminal-defense Brady subpoena, CA SB 34 compliance, and automated speed/red-light ticket contest guides.',
    canonicalPath: '/guides',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'Fourth Route Legal & Civic Guides',
      url: `${SITE}/guides`,
    },
    bodyHtml: `
      <h1>Surveillance Discovery, FOIA &amp; Ticket Defense Guides</h1>
      <p class="lead">Actionable public-records reference guides built on Fourth Route’s 50-state camera and agency database.</p>
      <div class="grid" style="grid-template-columns:1fr;">
        ${guides
          .map(
            g => `<a class="card" style="display:block;margin:0;" href="/guides/${g.slug}">
              <h2 style="margin:0 0 6px;color:#fff;">${escapeHtml(g.h1)}</h2>
              <p style="margin:0;color:#94a3b8;font-size:14px;">${escapeHtml(g.description)}</p>
            </a>`
          )
          .join('')}
      </div>`,
    activeNav: 'guides',
  });

  return { indexHtml, guideOutputs };
}

async function generateSeo() {
  const webBuildDir = path.join(__dirname, '../web-build');
  const indexPath = path.join(webBuildDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error('web-build/index.html missing; run expo export:web first');
  }
  const baseHtml = fs.readFileSync(indexPath, 'utf8');
  const today = new Date().toISOString().slice(0, 10);

  // 1. Write robots.txt
  fs.writeFileSync(
    path.join(webBuildDir, 'robots.txt'),
    `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`
  );

  // 2. Write per-route SPA HTML shells
  const sitemapUrls = [];
  for (const [routePath, meta] of Object.entries(seoRoutes.routes)) {
    const loc = `${SITE}${routePath === '/' ? '/' : routePath}`;
    sitemapUrls.push({ loc, priority: meta.priority, changefreq: meta.changefreq });
    if (routePath === '/') continue;
    const html = buildRouteShellHtml(baseHtml, routePath, meta);
    fs.writeFileSync(path.join(webBuildDir, meta.file), html);
  }

  // Write non-indexed affiliate redirect SPA shell (/slnt -> slnt.html) so Vercel serves 200 + Analytics
  let slntHtml = buildRouteShellHtml(baseHtml, '/slnt', {
    title: 'Redirecting to SLNT® — Fourth Route',
    description: 'Fourth Route partner referral redirect to SLNT® Faraday gear.',
  });
  slntHtml = slntHtml.replace('</head>', '<meta name="robots" content="noindex,nofollow"></head>');
  fs.writeFileSync(path.join(webBuildDir, 'slnt.html'), slntHtml);

  // 3. Fetch live portal/compliance/enforcement/retail feeds for programmatic SEO pages
  let agenciesResp = null;
  let complianceResp = null;
  let enforcementResp = null;
  let retailResp = null;
  try {
    const settled = await Promise.allSettled([
      fetchJson('/agencies?limit=2000&include_states=true'),
      fetchJson('/compliance/feed'),
      fetchJson('/enforcement/feed'),
      fetchJson('/retail/feed'),
    ]);
    if (settled[0].status === 'fulfilled') agenciesResp = settled[0].value;
    if (settled[1].status === 'fulfilled') complianceResp = settled[1].value;
    if (settled[2].status === 'fulfilled') enforcementResp = settled[2].value;
    if (settled[3].status === 'fulfilled') retailResp = settled[3].value;
  } catch (err) {
    console.warn(`⚠️  SEO feed fetch skipped (${err.message})`);
  }

  // 4. Write legal/civic guides
  const { indexHtml: guidesIndexHtml, guideOutputs } = buildGuides({
    agenciesSummary: agenciesResp?.summary || { total_matching: 1528, unaudited_count: 807 },
    complianceSummary: complianceResp?.summary,
    enforcementSummary: enforcementResp?.summary,
    retailFeed: retailResp,
  });
  fs.writeFileSync(path.join(webBuildDir, 'guides.html'), guidesIndexHtml);
  sitemapUrls.push({ loc: `${SITE}/guides`, priority: '0.8', changefreq: 'weekly' });
  const guidesDir = path.join(webBuildDir, 'guides');
  fs.mkdirSync(guidesDir, { recursive: true });
  for (const g of guideOutputs) {
    fs.writeFileSync(path.join(guidesDir, `${g.slug}.html`), g.html);
    sitemapUrls.push({ loc: g.url, priority: '0.8', changefreq: 'monthly' });
  }

  // 5. Write programmatic state + agency dossier pages
  let agencyCount = 0;
  let stateCount = 0;
  if (agenciesResp?.agencies?.length) {
    const sb34Map = new Map((complianceResp?.sb34_alerts || []).map(a => [a.slug, a]));
    const retMap = new Map((complianceResp?.retention_overruns || []).map(a => [a.slug, a]));
    const enfPrograms = enforcementResp?.programs || [];

    fs.writeFileSync(
      path.join(webBuildDir, 'agencies.html'),
      buildAgenciesIndexHtml(agenciesResp.states || [], agenciesResp.summary || {})
    );
    sitemapUrls.push({ loc: `${SITE}/agencies`, priority: '0.9', changefreq: 'weekly' });

    const byState = new Map();
    const agencyDir = path.join(webBuildDir, 'agency');
    const stateDir = path.join(webBuildDir, 'agencies');
    fs.mkdirSync(agencyDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });

    for (const agency of agenciesResp.agencies) {
      if (!agency.slug || !/^[a-z0-9-]+$/i.test(agency.slug)) continue;
      const st = (agency.state || '').toUpperCase();
      if (st) {
        if (!byState.has(st)) byState.set(st, []);
        byState.get(st).push(agency);
      }
      const { canonicalUrl, html } = buildAgencyHtml(agency, sb34Map, retMap);
      fs.writeFileSync(path.join(agencyDir, `${agency.slug}.html`), html);
      sitemapUrls.push({ loc: canonicalUrl, priority: '0.7', changefreq: 'weekly' });
      agencyCount += 1;
    }

    for (const [stCode, list] of byState.entries()) {
      const { canonicalUrl, html } = buildStateDirectoryHtml(stCode, list, enfPrograms);
      fs.writeFileSync(path.join(stateDir, `${stCode.toLowerCase()}.html`), html);
      sitemapUrls.push({ loc: canonicalUrl, priority: '0.8', changefreq: 'weekly' });
      stateCount += 1;
    }
  } else {
    console.warn('⚠️  Could not fetch /agencies feed; generated route shells & guides only.');
  }

  // 6. Write deduplicated sitemap.xml
  const seen = new Set();
  const xmlEntries = [];
  for (const item of sitemapUrls) {
    if (seen.has(item.loc)) continue;
    seen.add(item.loc);
    xmlEntries.push(
      `  <url><loc>${escapeXml(item.loc)}</loc><lastmod>${today}</lastmod><changefreq>${item.changefreq}</changefreq><priority>${item.priority}</priority></url>`
    );
  }
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${xmlEntries.join('\n')}\n</urlset>\n`;
  fs.writeFileSync(path.join(webBuildDir, 'sitemap.xml'), sitemapXml);

  console.log(
    `✅ Generated SEO bundle: ${Object.keys(seoRoutes.routes).length} app shells, ${guideOutputs.length} guides, ${stateCount} state directories, ${agencyCount} agency pages, robots.txt & sitemap.xml (${xmlEntries.length} URLs)`
  );
}

module.exports = { generateSeo };

if (require.main === module) {
  generateSeo().catch(err => {
    console.error('❌ SEO generation failed:', err);
    process.exit(1);
  });
}
