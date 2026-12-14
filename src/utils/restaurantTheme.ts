import { Restaurant } from '../types/menu';

/**
 * Identifies TIPTOP Restaurant & Lounge so its bespoke Champagne & Deep Forest Green
 * customer storefront theme applies exclusively to TIPTOP without altering any other
 * restaurant (e.g. RocoMamas Lubumbashi or Urban Table).
 */
export function isTiptopLoungeTheme(restaurant: Restaurant | null | undefined): boolean {
  if (!restaurant) return false;
  const id = (restaurant.id || '').trim().toLowerCase();
  const slug = (restaurant.slug || '').trim().toLowerCase();
  const primary = (restaurant.primaryColor || '').trim().toUpperCase();
  const secondary = (restaurant.secondaryColor || '').trim().toUpperCase();
  return (
    id.startsWith('tiptop-') ||
    slug.startsWith('tiptop-') ||
    (primary === '#263D35' && (secondary === '#71877D' || secondary === '#D6C5A2'))
  );
}

/**
 * Enables live table ordering and restaurateur messaging strictly for
 * RocoMamas Lubumbashi and TIPTOP Restaurant & Lounge without altering other venues.
 */
export function isOrderMessagingEnabled(restaurant: Restaurant | null | undefined): boolean {
  if (!restaurant) return false;
  const id = (restaurant.id || '').trim().toLowerCase();
  const slug = (restaurant.slug || '').trim().toLowerCase();
  return (
    id.startsWith('rocomamas') ||
    slug.startsWith('rocomamas') ||
    id.startsWith('tiptop-') ||
    slug.startsWith('tiptop-')
  );
}

export const TIPTOP_DEFAULT_HERO_IMAGE =
  '/src/assets/images/hero_tiptop_grill_platter_1796325998762.jpg';

export const TIPTOP_PALETTE = {
  champagneBg: '#D6C5A2',
  champagneAlt: '#CEBC97',
  champagneCard: '#F0E5D0',
  champagneElevated: '#E6D7B8',
  forestGreen: '#263D35',
  forestGreenHover: '#1D3029',
  sageBorder: '#71877D',
  darkBrown: '#3E2A1E',
  mutedBrown: '#543D2E',
} as const;

export function buildTiptopInitialShellRestaurant(slug: string): Restaurant {
  const cleanSlug = slug.trim() || 'tiptop-lubumbashi-mx7xcm2a';
  return {
    id: cleanSlug,
    slug: cleanSlug,
    name: 'TIPTOP Restaurant & Lounge',
    city: 'Lubumbashi',
    country: { fr: 'RDC', en: 'DRC' },
    address: {
      fr: 'Lubumbashi, Haut-Katanga, RDC',
      en: 'Lubumbashi, Haut-Katanga, DRC',
    },
    hours: {
      fr: 'Lun – Dim : 11h00 – 23h30',
      en: 'Mon – Sun: 11:00 AM – 11:30 PM',
    },
    phone: '',
    tagline: {
      fr: 'Good Food. Great Moments.',
      en: 'Good Food. Great Moments.',
    },
    description: {
      fr: 'Lounge chic & cuisine gastronomique internationale au cœur de Lubumbashi : grillades premium, spécialités du chef et cocktails signature.',
      en: 'Chic lounge & modern international dining in the heart of Lubumbashi: premium grill platters, chef signatures, and craft cocktails.',
    },
    demoDisclaimer: {
      fr: 'TIPTOP Restaurant & Lounge · Lubumbashi',
      en: 'TIPTOP Restaurant & Lounge · Lubumbashi',
    },
    heroImage: TIPTOP_DEFAULT_HERO_IMAGE,
    logoUrl: '',
    primaryColor: TIPTOP_PALETTE.forestGreen,
    secondaryColor: TIPTOP_PALETTE.sageBorder,
    isActive: true,
    ownerId: '',
    isDemo: false,
  };
}
