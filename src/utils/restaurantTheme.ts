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
