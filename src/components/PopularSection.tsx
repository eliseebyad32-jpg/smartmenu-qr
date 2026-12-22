import React from 'react';
import { Flame, Plus } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { Category, MenuItem, Restaurant } from '../types/menu';
import { isTiptopLoungeTheme } from '../utils/restaurantTheme';
import { CulinaryImage, warmImageCache } from './CulinaryImage';

interface PopularSectionProps {
  restaurant: Restaurant;
  items: MenuItem[];
  categories: Category[];
  onSelectDish: (dish: MenuItem) => void;
}

export const PopularSection: React.FC<PopularSectionProps> = ({
  restaurant,
  items,
  categories,
  onSelectDish,
}) => {
  const { t, pickField, formatFC } = useLanguage();
  const { addToCart } = useCart();
  const { showToast } = useToast();

  const popular = items.filter((item) => item.isPopular && item.isAvailable).slice(0, 6);
  if (popular.length === 0) return null;

  const loungeTheme = isTiptopLoungeTheme(restaurant);
  const primary = restaurant.primaryColor || '#DC2626';
  const secondary = restaurant.secondaryColor || '#F97316';

  const getCategoryName = (id: MenuItem['categoryId']) => {
    const found = categories.find((c) => c.id === id);
    return found ? pickField('category', found.id, 'name', found.name, found.restaurantId ?? null) : id;
  };

  return (
    <section
      id="popular"
      className={
        loungeTheme
          ? 'py-14 sm:py-18 border-b border-[#71877D]/35 bg-[#D6C5A2]'
          : 'py-14 sm:py-18 border-b border-zinc-800/70 bg-[#09090B]'
      }
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl mb-8">
          <p
            style={loungeTheme ? undefined : { color: primary }}
            className={`text-xs sm:text-sm font-semibold tracking-wide ${
              loungeTheme ? 'text-[#263D35]' : ''
            }`}
          >
            {t.popular.eyebrow}
          </p>
          <h2
            style={{ textWrap: 'balance' }}
            className={`mt-1 font-display text-3xl sm:text-4xl font-bold tracking-tight ${
              loungeTheme ? 'text-[#263D35]' : 'text-white'
            }`}
          >
            {t.popular.title}
          </h2>
          <p
            className={`mt-2 text-sm sm:text-base leading-relaxed ${
              loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-400'
            }`}
          >
            {restaurant.id === 'rocomamas-lubumbashi' ||
            (restaurant.isDemo && !loungeTheme)
              ? t.popular.subtitle
              : `${t.popular.subtitleVenuePrefix} ${restaurant.name}.`}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {popular.map((dish) => (
            <div
              key={dish.id}
              onClick={() => onSelectDish(dish)}
              onMouseEnter={() => warmImageCache(dish.image, 'medium')}
              onFocus={() => warmImageCache(dish.image, 'medium')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectDish(dish);
                }
              }}
              className={
                loungeTheme
                  ? 'group text-start flex items-stretch gap-3.5 rounded-2xl bg-[#F0E5D0] border border-[#71877D]/45 hover:border-[#263D35] p-3 transition-transform duration-150 hover:-translate-y-0.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#263D35] shadow-sm'
                  : 'group text-start flex items-stretch gap-3.5 rounded-2xl bg-[#141418] border border-zinc-800/90 hover:border-red-500/50 p-3 transition-transform duration-150 hover:-translate-y-0.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-orange-500'
              }
            >
              <div
                className={`w-24 h-24 shrink-0 rounded-xl overflow-hidden self-center ${
                  loungeTheme ? 'bg-[#E6D7B8]' : 'bg-zinc-900'
                }`}
              >
                <CulinaryImage
                  src={dish.image}
                  alt={pickField('menu_item', dish.id, 'name', dish.name, dish.restaurantId)}
                  variant="thumb"
                  width={96}
                  height={96}
                  loungeTheme={loungeTheme}
                  className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
                />
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between">
                <div>
                  <div
                    className={`flex items-center gap-1.5 text-[11px] truncate ${
                      loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
                    }`}
                  >
                    <span>{getCategoryName(dish.categoryId)}</span>
                    {dish.spiceLevel && dish.spiceLevel > 0 ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            loungeTheme ? 'text-[#7C2D12]' : 'text-orange-400'
                          }`}
                        >
                          <Flame className="w-3 h-3" aria-hidden="true" />
                          <span>{dish.spiceLevel}/3</span>
                        </span>
                      </>
                    ) : null}
                  </div>
                  <h3
                    className={`mt-0.5 text-sm sm:text-base font-semibold transition-colors truncate ${
                      loungeTheme
                        ? 'text-[#263D35] group-hover:text-[#1D3029]'
                        : 'text-white group-hover:text-orange-400'
                    }`}
                  >
                    {pickField('menu_item', dish.id, 'name', dish.name, dish.restaurantId)}
                  </h3>
                  <p
                    className={`mt-1 text-xs line-clamp-2 leading-snug ${
                      loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-400'
                    }`}
                  >
                    {pickField('menu_item', dish.id, 'description', dish.description, dish.restaurantId)}
                  </p>
                </div>

                <div className="mt-2 flex items-center justify-between gap-2">
                  <span
                    dir="ltr"
                    style={loungeTheme ? undefined : { color: secondary }}
                    className={`font-mono text-sm font-bold tabular-nums ${
                      loungeTheme ? 'text-[#263D35]' : ''
                    }`}
                  >
                    {formatFC(dish.priceFC)}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      addToCart(restaurant.id, dish, 1);
                      showToast(
                        `${t.toast.addedToCart} ${pickField('menu_item', dish.id, 'name', dish.name, dish.restaurantId)}`
                      );
                    }}
                    style={loungeTheme ? undefined : { backgroundColor: primary }}
                    aria-label={`${t.menu.addToCart} ${pickField('menu_item', dish.id, 'name', dish.name, dish.restaurantId)}`}
                    className={
                      loungeTheme
                        ? 'min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold bg-[#263D35] hover:bg-[#1D3029] text-[#F0E5D0] transition cursor-pointer shrink-0'
                        : 'min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1 text-xs font-semibold text-white hover:brightness-110 transition cursor-pointer shrink-0'
                    }
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.menu.addShort}</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
