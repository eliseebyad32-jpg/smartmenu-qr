import React, { useEffect, useState } from 'react';
import { Ban, CheckCircle2, Clock, Flame, Minus, Plus, ShoppingBag, X } from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { Category, MenuItem, Restaurant } from '../types/menu';
import { isTiptopLoungeTheme } from '../utils/restaurantTheme';
import { CulinaryImage } from './CulinaryImage';

interface DishDetailModalProps {
  dish: MenuItem | null;
  restaurant: Restaurant;
  categories: Category[];
  onClose: () => void;
}

export const DishDetailModal: React.FC<DishDetailModalProps> = ({
  dish,
  restaurant,
  categories,
  onClose,
}) => {
  const { t, pickField, formatFC } = useLanguage();
  const { addToCart } = useCart();
  const { showToast } = useToast();
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState('');

  useEffect(() => {
    setQuantity(1);
    setNote('');
  }, [dish?.id]);

  useEffect(() => {
    if (!dish) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [dish, onClose]);

  if (!dish) return null;

  const loungeTheme = isTiptopLoungeTheme(restaurant);
  const category = categories.find((c) => c.id === dish.categoryId);
  const spiceLabel =
    dish.spiceLevel === 3
      ? t.menu.spiceHot
      : dish.spiceLevel === 2
      ? t.menu.spiceMedium
      : dish.spiceLevel === 1
      ? t.menu.spiceMild
      : t.menu.spiceNone;

  const handleAdd = () => {
    if (!dish.isAvailable) return;
    addToCart(restaurant.id, dish, quantity, note);
    showToast(
      `${t.toast.addedToCart} ${quantity}x ${pickField('menu_item', dish.id, 'name', dish.name, dish.restaurantId)}`
    );
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dish-detail-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={
          loungeTheme
            ? 'w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-[#F0E5D0] border border-[#71877D]/55 overflow-hidden shadow-2xl max-h-[90dvh] flex flex-col animate-modal-in pb-[env(safe-area-inset-bottom)] sm:pb-0'
            : 'w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-[#141418] border border-zinc-800 overflow-hidden shadow-2xl max-h-[90dvh] flex flex-col animate-modal-in pb-[env(safe-area-inset-bottom)] sm:pb-0'
        }
      >
        <div
          className={`relative aspect-[16/10] w-full shrink-0 ${
            loungeTheme ? 'bg-[#E6D7B8]' : 'bg-zinc-900'
          }`}
        >
          <CulinaryImage
            src={dish.image}
            alt={pickField('menu_item', dish.id, 'name', dish.name, dish.restaurantId)}
            variant="medium"
            priority
            loungeTheme={loungeTheme}
            className="w-full h-full object-cover"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t.menu.close}
            className={
              loungeTheme
                ? 'absolute top-3 end-3 z-20 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-[#263D35]/85 text-[#F0E5D0] hover:bg-[#263D35] transition-colors cursor-pointer'
                : 'absolute top-3 end-3 z-20 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-black/70 text-white hover:bg-black transition-colors cursor-pointer'
            }
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div>
            <div
              className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${
                loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
              }`}
            >
              <span>
                {category
                  ? pickField('category', category.id, 'name', category.name, category.restaurantId ?? null)
                  : dish.categoryId}
              </span>
              <span aria-hidden="true">·</span>
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  loungeTheme
                    ? dish.isAvailable
                      ? 'text-[#263D35]'
                      : 'text-[#7C2D12]'
                    : dish.isAvailable
                    ? 'text-emerald-400'
                    : 'text-red-400'
                }`}
              >
                {dish.isAvailable ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.menu.available}</span>
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.menu.unavailable}</span>
                  </>
                )}
              </span>
            </div>

            <h3
              id="dish-detail-title"
              className={`mt-2 font-display text-3xl font-bold tracking-tight ${
                loungeTheme ? 'text-[#263D35]' : 'text-white'
              }`}
            >
              {pickField('menu_item', dish.id, 'name', dish.name, dish.restaurantId)}
            </h3>

            <p
              className={`mt-2.5 text-sm sm:text-base leading-relaxed ${
                loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'
              }`}
            >
              {pickField('menu_item', dish.id, 'description', dish.description, dish.restaurantId)}
            </p>
          </div>

          <div
            className={`pt-4 border-t ${
              loungeTheme ? 'border-[#71877D]/35' : 'border-zinc-800/80'
            }`}
          >
            <p
              className={`text-xs font-semibold tracking-wide ${
                loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'
              }`}
            >
              {t.menu.ingredientsLabel}
            </p>
            <p
              className={`mt-1.5 text-sm leading-relaxed ${
                loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'
              }`}
            >
              {pickField('menu_item', dish.id, 'ingredients', dish.ingredients, dish.restaurantId)}
            </p>
          </div>

          <div
            className={`flex flex-wrap items-center gap-6 pt-1 text-xs sm:text-sm ${
              loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'
            }`}
          >
            {dish.prepMinutes ? (
              <div className="inline-flex items-center gap-1.5">
                <Clock
                  className={`w-4 h-4 ${loungeTheme ? 'text-[#263D35]' : 'text-orange-400'}`}
                  aria-hidden="true"
                />
                <span className="tabular-nums">
                  {t.menu.prepTime} {dish.prepMinutes} {t.menu.minutes}
                </span>
              </div>
            ) : null}

            <div className="inline-flex items-center gap-1.5">
              <Flame
                className={`w-4 h-4 ${loungeTheme ? 'text-[#7C2D12]' : 'text-red-500'}`}
                aria-hidden="true"
              />
              <span>{spiceLabel}</span>
            </div>
          </div>

          {dish.isAvailable && (
            <div className="pt-2">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t.menu.itemNotePlaceholder}
                className={
                  loungeTheme
                    ? 'w-full min-h-[42px] px-3.5 rounded-xl bg-[#E6D7B8] border border-[#71877D]/55 text-base sm:text-sm text-[#263D35] placeholder:text-[#543D2E]/75 focus:outline-none focus:border-[#263D35]'
                    : 'w-full min-h-[42px] px-3.5 rounded-xl bg-zinc-900 border border-zinc-800 text-base sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500'
                }
              />
            </div>
          )}

          <div
            className={`pt-4 border-t flex flex-wrap items-center justify-between gap-4 ${
              loungeTheme ? 'border-[#71877D]/40' : 'border-zinc-800'
            }`}
          >
            <div>
              <p className={`text-xs ${loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'}`}>
                {restaurant.id === 'rocomamas-lubumbashi' || (restaurant.isDemo && !loungeTheme)
                  ? t.menu.priceLabel
                  : t.menu.priceLabelPlain}
              </p>
              <p
                dir="ltr"
                style={loungeTheme ? undefined : { color: restaurant.secondaryColor || '#F97316' }}
                className={`font-mono text-2xl font-bold tabular-nums text-start ${
                  loungeTheme ? 'text-[#263D35]' : ''
                }`}
              >
                {formatFC(dish.priceFC * quantity)}
              </p>
            </div>

            {dish.isAvailable ? (
              <div className="flex items-center gap-2.5">
                <div
                  className={
                    loungeTheme
                      ? 'inline-flex items-center rounded-lg bg-[#E6D7B8] border border-[#71877D]/55'
                      : 'inline-flex items-center rounded-lg bg-zinc-900 border border-zinc-800'
                  }
                >
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    aria-label={t.cart.decreaseQty}
                    className={`min-h-[44px] min-w-[40px] flex items-center justify-center cursor-pointer ${
                      loungeTheme
                        ? 'text-[#263D35] hover:bg-[#D6C5A2]/60 rounded-s-lg'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span
                    className={`px-2.5 font-mono text-sm font-semibold tabular-nums ${
                      loungeTheme ? 'text-[#263D35]' : 'text-white'
                    }`}
                  >
                    {quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => q + 1)}
                    aria-label={t.cart.increaseQty}
                    className={`min-h-[44px] min-w-[40px] flex items-center justify-center cursor-pointer ${
                      loungeTheme
                        ? 'text-[#263D35] hover:bg-[#D6C5A2]/60 rounded-e-lg'
                        : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleAdd}
                  style={loungeTheme ? undefined : { backgroundColor: restaurant.primaryColor || '#DC2626' }}
                  className={
                    loungeTheme
                      ? 'inline-flex items-center gap-2 min-h-[44px] px-5 rounded-lg bg-[#263D35] hover:bg-[#1D3029] text-sm font-semibold text-[#F0E5D0] transition cursor-pointer'
                      : 'inline-flex items-center gap-2 min-h-[44px] px-5 rounded-lg text-sm font-semibold text-white hover:brightness-110 transition cursor-pointer'
                  }
                >
                  <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                  <span>{t.menu.addToCart}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className={
                  loungeTheme
                    ? 'min-h-[44px] px-6 rounded-lg bg-[#263D35] hover:bg-[#1D3029] text-sm font-semibold text-[#F0E5D0] transition-colors cursor-pointer'
                    : 'min-h-[44px] px-6 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-sm font-semibold text-white transition-colors cursor-pointer'
                }
              >
                {t.menu.close}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
