export interface PartnerConfig {
  id: 'slnt';
  layerBadge: string;
  name: string;
  handle: string;
  headline: string;
  threatVector: string;
  solutionSummary: string;
  specs: string[];
  url: string;
  /** Optional code to copy; if null/empty, discount is applied automatically via referral link */
  promoCode?: string;
  promoBoxLabel?: string;
  promoBoxValue?: string;
  seasonalNote?: string;
  offerBadge: string;
  ctaLabel: string;
  shortPillLabel: string;
  shortHeroSub: string;
  accentColor: string;
}

export const PARTNER_PROMO_CODE = 'FOURTHROUTE';
export const KOFI_URL = 'https://ko-fi.com/fourthroute';
export const INSTAGRAM_URL = 'https://instagram.com/fourthroute';
export const GITHUB_URL = 'https://github.com/bthornley/fourth-route';

/**
 * SLNT End-of-Year Sale window: Dec 15 00:00 ET (05:00Z) through
 * Dec 31 23:59 PT (Jan 1 2027 07:59Z). Reverts to standard 10% off Jan 1.
 */
function getSlntEoyPhase(now = new Date()): 'upcoming' | 'active' | 'standard' {
  const start = Date.UTC(2026, 11, 15, 5, 0, 0);
  const end = Date.UTC(2027, 0, 1, 8, 0, 0);
  const ts = now.getTime();
  if (ts < start) return 'upcoming';
  if (ts < end) return 'active';
  return 'standard';
}

const slntEoyPhase = getSlntEoyPhase();
const slntEoyActive = slntEoyPhase === 'active';

export const PARTNERS: Record<'slnt', PartnerConfig> = {
  slnt: {
    id: 'slnt',
    layerBadge: 'LAYER 02 · HARDWARE SIGNAL CONTROL',
    name: 'SLNT® Signal-Blocking Gear',
    handle: '@goslnt',
    headline: 'The Analog Off Switch: Block Cellular, Wi-Fi, Bluetooth, GPS & RFID',
    threatVector:
      'Airplane mode and software privacy settings are soft switches — your phone and key fob can still connect, transmit, and be reached in the background along your commute.',
    solutionSummary:
      'SLNT® builds the physical analog off switch for modern life: patented Silent Pocket® Faraday sleeves with magnetic closure that create a brick wall for your wireless signals so your device cannot connect, track, transmit, or be reached until you choose to take it back online.',
    specs: [
      'Blocks Cellular, Wi-Fi, Bluetooth, GPS, RFID/NFC, Satellite, EMP & EMF',
      'Patented Silent Pocket® Faraday Sleeve Insert with magnetic closure',
      'Trusted by 350k+ customers & Special Operations (9 military contracts)',
    ],
    url: 'https://www.slnt.com/FOURTHROUTE',
    promoCode: 'FOURTHROUTE',
    promoBoxLabel: slntEoyActive ? 'REFERRAL LINK + CODE' : '10% OFF CODE',
    promoBoxValue: 'FOURTHROUTE',
    seasonalNote:
      slntEoyPhase === 'active'
        ? '🎯 End-of-Year Sale (Dec 15–31): Up to 40% off select SLNT® gear + FREE RFID Blocking Card Wallet on $150+ orders via slnt.com/FOURTHROUTE — plus code FOURTHROUTE (10% off eligible items).'
        : slntEoyPhase === 'upcoming'
          ? '✓ 10% off eligible gear automatically via slnt.com/FOURTHROUTE (or code FOURTHROUTE) · Upcoming Dec 15–31 End-of-Year Sale: Up to 40% off select gear + FREE RFID Blocking Card Wallet at $150+.'
          : '✓ 10% off automatically via slnt.com/FOURTHROUTE (or code FOURTHROUTE) — every order helps fund Fourth Route’s free 50-state server costs.',
    offerBadge: slntEoyActive
      ? 'Up to 40% Off + Free Wallet $150+ (Dec 15–31 via FOURTHROUTE)'
      : slntEoyPhase === 'upcoming'
        ? '10% Off · Dec 15–31 Up to 40% Off'
        : '10% Off via Link or Code FOURTHROUTE',
    ctaLabel: slntEoyActive
      ? 'Go SLNT · Shop End-of-Year Sale via Referral Link (Up to 40% Off) ↗'
      : 'Go SLNT · Shop via Referral Link (Code FOURTHROUTE) ↗',
    shortPillLabel: slntEoyActive
      ? '📵 Go SLNT® (Up to 40% Off + Free Wallet)'
      : '📵 Go SLNT® (10% Off)',
    shortHeroSub: slntEoyActive ? 'Up to 40% Off + Free Wallet ↗' : '10% Off via Link ↗',
    accentColor: '#38bdf8',
  },
};
