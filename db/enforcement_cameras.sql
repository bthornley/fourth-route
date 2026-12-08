-- Automated Enforcement (Speed & Red-Light / Right-Turn-on-Red) Support
-- 1) Separate surveillance ALPRs vs. speed vs. red_light/RTOR cameras cleanly on `cameras` & `camera_reports`
-- 2) Track AB 645 / SB 720 / municipal enforcement programs, vendor economics, retention rules & calibration URLs
-- 3) Track top-ticketed speed & red-light/RTOR hotspots from municipal open data portals

ALTER TABLE cameras ADD COLUMN IF NOT EXISTS camera_category TEXT NOT NULL DEFAULT 'alpr';
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS external_key TEXT UNIQUE;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS enforcement_rule TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS fine_range TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS retention_summary TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS program_url TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS status_label TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS city TEXT;
ALTER TABLE cameras ADD COLUMN IF NOT EXISTS state CHAR(2);

CREATE INDEX IF NOT EXISTS cameras_category_idx ON cameras (camera_category);
CREATE INDEX IF NOT EXISTS cameras_state_cat_idx ON cameras (state, camera_category);

ALTER TABLE camera_reports ADD COLUMN IF NOT EXISTS camera_category TEXT NOT NULL DEFAULT 'alpr';

CREATE TABLE IF NOT EXISTS enforcement_programs (
    id                          SERIAL PRIMARY KEY,
    program_key                 TEXT UNIQUE NOT NULL,
    city                        TEXT NOT NULL,
    state                       CHAR(2) NOT NULL,
    agency_name                 TEXT NOT NULL,
    camera_type                 TEXT NOT NULL, -- 'speed' | 'red_light' | 'speed_and_red_light'
    vendor                      TEXT NOT NULL,
    status                      TEXT NOT NULL, -- 'live' | 'warning_period' | 'under_construction' | 'terminated' | 'rebooting'
    live_date                   DATE,
    camera_count                INTEGER,
    statute                     TEXT,
    trigger_threshold           TEXT,
    fine_structure              TEXT,
    contract_value_usd          BIGINT,
    annual_cost_usd             BIGINT,
    projected_gross_revenue_usd BIGINT,
    fee_model                   TEXT,
    retention_rule              TEXT,
    rtor_enforcement            BOOLEAN NOT NULL DEFAULT FALSE,
    rtor_notes                  TEXT,
    program_url                 TEXT NOT NULL,
    calibration_url             TEXT,
    impact_report_url           TEXT,
    summary                     TEXT NOT NULL,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_enf_programs_state ON enforcement_programs (state, status);

CREATE TABLE IF NOT EXISTS enforcement_hotspots (
    id              SERIAL PRIMARY KEY,
    hotspot_key     TEXT UNIQUE NOT NULL,
    city            TEXT NOT NULL,
    state           CHAR(2) NOT NULL,
    camera_type     TEXT NOT NULL, -- 'speed' | 'red_light'
    intersection    TEXT NOT NULL,
    lat             DOUBLE PRECISION,
    lon             DOUBLE PRECISION,
    citations_count INTEGER,
    period_label    TEXT,
    rtor_share_note TEXT,
    source_label    TEXT NOT NULL,
    source_url      TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_enf_hotspots_state ON enforcement_hotspots (state, citations_count DESC NULLS LAST);

ALTER TABLE enforcement_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE enforcement_hotspots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE enforcement_programs FROM anon, authenticated, PUBLIC;
REVOKE ALL ON TABLE enforcement_hotspots FROM anon, authenticated, PUBLIC;

INSERT INTO enforcement_programs (
    program_key, city, state, agency_name, camera_type, vendor, status, live_date,
    camera_count, statute, trigger_threshold, fine_structure,
    contract_value_usd, annual_cost_usd, projected_gross_revenue_usd, fee_model,
    retention_rule, rtor_enforcement, rtor_notes, program_url, calibration_url, impact_report_url, summary
) VALUES
(
    'ca-long-beach-ab645-speed',
    'Long Beach', 'CA', 'Long Beach Department of Public Works', 'speed', 'Verra Mobility',
    'live', '2026-12-07', 18, 'CA AB 645 (Veh. Code § 22425)',
    '11+ mph over posted limit (rear plate only)',
    '$50 (11–15 over) · $100 (16–25 over) · $200 (26+ over) · $500 (100+ mph); 0 DMV points; low-income reductions',
    NULL, 2500000, 5000000, 'Flat-fee service agreement (per-ticket contingency banned under AB 645)',
    'Rear plate only, no facial/windshield imaging, no PD sharing; non-violation images deleted within 5 business days.',
    FALSE, NULL,
    'https://longbeach.gov/pw/projects/automated-speed-enforcement-system/',
    NULL,
    'https://longbeach.gov/globalassets/pw/media-library/documents/projects/automated-speed-enforcement/speed-system-impact-report',
    'Live civil citations began Dec 7, 2026 across 18 corridors (36 directional sensors) split evenly between high-injury streets and geographic council equity zones. Surplus revenue above ~$2.5M ops cost is legally restricted to local traffic calming within 3 years.'
),
(
    'ca-san-francisco-ab645-speed',
    'San Francisco', 'CA', 'SFMTA (San Francisco Municipal Transportation Agency)', 'speed', 'Verra Mobility',
    'live', '2025-08-05', 33, 'CA AB 645 (Veh. Code § 22425)',
    '11+ mph over posted limit (rear plate only)',
    '$50–$500 civil penalty (0 DMV points; income-based waivers/reductions available)',
    NULL, 1350000, NULL, 'Flat-fee vendor maintenance/ops (~$1.3M–$1.4M/yr vendor + ~$2.5M agency staffing/mailings)',
    'Rear plate only; non-violations destroyed within 5 business days; publishes public camera calibration reports.',
    FALSE, NULL,
    'https://www.sfmta.com/projects/speed-safety-cameras',
    'https://www.sfmta.com/reports/speed-safety-camera-calibrations',
    NULL,
    'First CA AB 645 city to go live across 33 bidirectional safety corridors, paired with online monthly radar/camera calibration logs.'
),
(
    'ca-los-angeles-ab645-speed',
    'Los Angeles', 'CA', 'Los Angeles Department of Transportation (LADOT)', 'speed', 'Verra Mobility',
    'under_construction', NULL, 125, 'CA AB 645 (Veh. Code § 22425)',
    '11+ mph over posted limit (rear plate only)',
    '$50–$500 civil penalty; 0 DMV points',
    38000000, NULL, NULL, 'Flat-fee multi-year deployment (~$38M reported contract value across 125 corridors)',
    'AB 645 5-business-day purge for non-violations; Public Works/DOT siloed from LAPD.',
    FALSE, NULL,
    'https://ladot.lacity.gov/speed-safety-system',
    NULL, NULL,
    'Largest AB 645 deployment in California covering 125 school and high-injury corridor systems citywide with Verra Mobility.'
),
(
    'ca-oakland-ab645-speed',
    'Oakland', 'CA', 'Oakland Department of Transportation (OakDOT)', 'speed', 'Verra Mobility',
    'live', NULL, 18, 'CA AB 645 (Veh. Code § 22425)',
    '11+ mph over posted limit (rear plate only)',
    '$50–$500 civil penalty; 0 DMV points',
    4865000, 973000, NULL, 'Flat-fee 6-yr contract capped at $4,865,000 (~$4,500/camera/month)',
    'AB 645 strict 5-day non-violation purge & public Use Policy.',
    FALSE, NULL,
    'https://www.oaklandca.gov/Public-Safety-Streets/Traffic-Safety/Speed-Safety-Cameras-Pilot-Program',
    NULL, NULL,
    '18 AB 645 high-injury speed camera corridors approved with Verra Mobility at up to $4.865M over the 5-year active pilot.'
),
(
    'ca-san-jose-ab645-speed',
    'San Jose', 'CA', 'San Jose Department of Transportation (SJDOT)', 'speed', 'Verra Mobility',
    'under_construction', NULL, 33, 'CA AB 645 (Veh. Code § 22425)',
    '11+ mph over posted limit (rear plate only)',
    '$50–$500 civil penalty; 0 DMV points',
    NULL, NULL, NULL, 'Flat-fee municipal contract (approved Nov 2026 for 33 systems / 66 sensors)',
    'AB 645 5-business-day non-violation deletion & zero DMV points.',
    FALSE, NULL,
    'https://www.sanjoseca.gov/your-government/departments-offices/transportation/projects/speed-cameras-project',
    NULL, NULL,
    'Council approved Verra Mobility in November 2026 to deploy 33 bidirectional systems (66 camera sensors) across Vision Zero corridors.'
),
(
    'ca-sfmta-redlight-rtor',
    'San Francisco', 'CA', 'SFMTA Red Light & Right-Turn Photo Enforcement', 'red_light', 'Verra Mobility',
    'live', NULL, 38, 'CVC § 21453 / SB 720',
    'Crossing limit line on red or failing to reach full 0 mph stop before Right Turn on Red',
    'Legacy criminal moving violation up to ~$486–$490 + 1 DMV point (SB 720 allows civil conversion to $100+ w/ 0 points)',
    NULL, NULL, NULL, 'Vendor maintenance & intersection monitoring contract',
    'Multi-frame intersection video + driver/plate stills retained per citation challenge schedules; expanded by 6 systems in late 2026.',
    TRUE, 'SFMTA actively enforces illegal rolling right-turns-on-red and posted No-Turn-on-Red intersections.',
    'https://www.sfmta.com/getting-around/drive-park/red-light-cameras',
    NULL, NULL,
    'San Francisco monitors high-collision intersections including late-2026 expansion locations covering both red-light running and rolling right-turn-on-red infractions.'
),
(
    'ca-sacramento-sb720-redlight',
    'Sacramento', 'CA', 'City of Sacramento (2024 Shutdown → 2026 SB 720 Reboot)', 'red_light', 'Legacy Terminated / SB 720 Evaluating',
    'rebooting', NULL, 20, 'CA SB 720 (Safer Streets Act)',
    'Proposed civil red-light & rolling right-turn enforcement across ~20 intersections',
    '2024 program ended (~$490/1pt tickets); 2026 workshops evaluate $100 civil first offense / 0 DMV points under SB 720',
    NULL, NULL, NULL, '2024 program ended due to high vendor & court costs; SB 720 shifts net revenue to local street calming',
    'City shut down legacy red-light cameras in 2024 alongside ~75 CA cities historically, before holding late-2026 SB 720 reboot workshops.',
    TRUE, 'Rolling right-turn-on-red (failing full 0 mph stop) historically accounted for steep share of CA red-light tickets.',
    'https://www.cityofsacramento.gov/',
    NULL, NULL,
    'Case study in automated enforcement economics: terminated legacy high-fine red-light program in 2024 over costs, now evaluating no-point $100 civil reboot under SB 720.'
),
(
    'il-chicago-enforcement',
    'Chicago', 'IL', 'Chicago DOT Automated Speed & Red Light Programs', 'speed_and_red_light', 'Verra Mobility',
    'live', NULL, 460, 'Chicago Municipal Code',
    'Speed: 6+ mph over in Children''s Safety Zones · Red Light: entry/rolling RTOR',
    'Speed: $35 (6–10 over) / $100 (11+ over) · Red Light: $100 civil penalty',
    NULL, NULL, NULL, 'Long-running municipal vendor contract with daily open-data violation reporting',
    'Publishes live Socrata APIs of every speed location (4i42-qv3h), red-light camera (thvf-6diy), and daily violation volumes.',
    TRUE, 'Chicago red-light cameras heavily cite rolling right-turns-on-red (0.1–10+ mph without full stop behind crosswalk).',
    'https://data.cityofchicago.org/',
    NULL, NULL,
    'One of the highest-volume automated enforcement cities in the US (~160 speed + 300 red-light camera intersections tracked via live open data).'
),
(
    'dc-ddot-ate',
    'Washington', 'DC', 'DC DDOT Automated Traffic Enforcement (ATE)', 'speed_and_red_light', 'Conduent / DDOT ATE',
    'live', NULL, 48, 'DC Code § 50-2209.01',
    'Speed (11+ mph over), Red Light / RTOR, Stop Sign & Gridlock sensors',
    '$100–$500 civil penalties depending on speed tier / violation class',
    NULL, NULL, NULL, 'Municipal enforcement program tracked on Open Data DC ArcGIS',
    'Tracked publicly via Open Data DC Transportation Sensors MapServer with fixed intersection coordinates.',
    TRUE, 'Includes right-turn-on-red & stop-sign cameras at DC intersections.',
    'https://opendata.dc.gov/',
    NULL, NULL,
    'Openly published ArcGIS sensor inventory covering speed, red-light, and stop-sign camera zones across the District of Columbia.'
)
ON CONFLICT (program_key) DO UPDATE SET
    status = EXCLUDED.status,
    live_date = EXCLUDED.live_date,
    camera_count = EXCLUDED.camera_count,
    contract_value_usd = EXCLUDED.contract_value_usd,
    annual_cost_usd = EXCLUDED.annual_cost_usd,
    projected_gross_revenue_usd = EXCLUDED.projected_gross_revenue_usd,
    summary = EXCLUDED.summary,
    updated_at = now();
