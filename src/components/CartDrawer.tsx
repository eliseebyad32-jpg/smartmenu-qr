import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Minus,
  Plus,
  Send,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import { useCart } from '../context/CartContext';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import { placeTableOrderInSupabase } from '../services/supabaseData';
import { Restaurant, RestaurantOrder } from '../types/menu';
import { saveCustomerOrderReceipt } from '../utils/customerOrderStorage';
import { copyTextToClipboard, sanitizeCustomerError } from '../utils/mobileCompat';
import { isOrderMessagingEnabled, isTiptopLoungeTheme } from '../utils/restaurantTheme';
import { CulinaryImage } from './CulinaryImage';

interface CartDrawerProps {
  restaurant: Restaurant;
  isOpen: boolean;
  onClose: () => void;
  onOrderPlaced?: (order: RestaurantOrder) => void;
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  restaurant,
  isOpen,
  onClose,
  onOrderPlaced,
}) => {
  const { t, pickField, formatFC } = useLanguage();
  const {
    getCart,
    updateQuantity,
    updateItemNote,
    removeFromCart,
    setOrderNotes,
    setTableNumber,
    clearCart,
  } = useCart();
  const { showToast } = useToast();
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [submittedOrder, setSubmittedOrder] = useState<RestaurantOrder | null>(null);
  const tableInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setOrderError(null);
      setSubmittedOrder(null);
      return;
    }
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
  }, [isOpen, restaurant.id, onClose]);

  if (!isOpen) return null;

  const loungeTheme = isTiptopLoungeTheme(restaurant);
  const orderEnabled = isOrderMessagingEnabled(restaurant);
  const { items, orderNotes, tableNumber } = getCart(restaurant.id);
  const totalFC = items.reduce((sum, c) => sum + c.item.priceFC * c.quantity, 0);

  const buildOrderSummaryText = () => {
    const lines = [
      `${restaurant.name} — SMARTMENU QR`,
      '--------------------------------',
      ...items.map((c) => {
        const noteStr = c.note ? ` [${c.note}]` : '';
        return `${c.quantity}x ${pickField('menu_item', c.item.id, 'name', c.item.name, c.item.restaurantId)} — ${formatFC(c.item.priceFC * c.quantity)}${noteStr}`;
      }),
      '--------------------------------',
      `${t.cart.totalLabel}: ${formatFC(totalFC)}`,
    ];
    if (orderNotes.trim()) {
      lines.push(`${t.cart.orderNotesLabel}: ${orderNotes.trim()}`);
    }
    return lines.join('\n');
  };

  const handleCopySummary = async () => {
    const ok = await copyTextToClipboard(buildOrderSummaryText());
    if (ok) {
      setCopiedSummary(true);
      showToast(t.cart.summaryCopied, 'info');
      window.setTimeout(() => setCopiedSummary(false), 2500);
    }
  };

  const handlePlaceOrder = async () => {
    if (submittingOrder || items.length === 0) return;
    setOrderError(null);

    const cleanTable = tableNumber.trim();
    if (!cleanTable) {
      setOrderError(t.cart.tableNumberRequired);
      showToast(t.cart.tableNumberRequired, 'error');
      tableInputRef.current?.focus();
      return;
    }

    setSubmittingOrder(true);
    try {
      const placed = await placeTableOrderInSupabase({
        restaurantId: restaurant.id,
        tableNumber: cleanTable,
        items: items.map((c) => ({
          itemId: c.item.id,
          quantity: c.quantity,
          note: c.note,
        })),
      });
      if (placed.trackingToken) {
        saveCustomerOrderReceipt({
          orderId: placed.id,
          trackingToken: placed.trackingToken,
          restaurantId: restaurant.id,
          restaurantSlug: restaurant.slug || restaurant.id,
          tableNumber: placed.tableNumber,
          totalFc: placed.totalFc,
          lastKnownStatus: placed.status,
          createdAt: placed.createdAt,
        });
      }
      clearCart(restaurant.id);
      showToast(`${t.cart.orderSentTitle} (${t.cart.tableLabelShort} ${placed.tableNumber})`);
      if (placed.trackingToken && onOrderPlaced) {
        onOrderPlaced(placed);
      } else {
        setSubmittedOrder(placed);
      }
    } catch (err) {
      const msg = sanitizeCustomerError(
        err,
        t.toast.supabaseError,
        t.sync.statusOffline
      );
      setOrderError(msg);
      showToast(msg, 'error');
    } finally {
      setSubmittingOrder(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-drawer-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={
          loungeTheme
            ? 'w-full max-w-md bg-[#F0E5D0] border-s border-[#71877D]/55 h-full flex flex-col shadow-2xl'
            : 'w-full max-w-md bg-[#111115] border-s border-zinc-800 h-full flex flex-col shadow-2xl'
        }
      >
        {/* Header */}
        <div
          className={`px-5 pb-4 pt-[max(1rem,env(safe-area-inset-top))] border-b flex items-center justify-between gap-4 ${
            loungeTheme ? 'border-[#71877D]/40 bg-[#E6D7B8]' : 'border-zinc-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <ShoppingBag
              className={`w-5 h-5 ${loungeTheme ? 'text-[#263D35]' : 'text-orange-400'}`}
              aria-hidden="true"
            />
            <div>
              <h2
                id="cart-drawer-title"
                className={`font-display text-2xl font-bold ${
                  loungeTheme ? 'text-[#263D35]' : 'text-white'
                }`}
              >
                {orderEnabled ? t.cart.orderTitle : t.cart.title}
              </h2>
              <p className={`text-xs ${loungeTheme ? 'text-[#543D2E]' : 'text-zinc-400'}`}>
                {restaurant.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.menu.close}
            className={`min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg cursor-pointer ${
              loungeTheme
                ? 'text-[#543D2E] hover:text-[#263D35] hover:bg-[#D6C5A2]/60'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Cart Items */}
        <div className="flex-1 overflow-y-auto sm-scroll-touch p-5 space-y-4">
          {orderEnabled && submittedOrder && items.length === 0 ? (
            <div
              className={
                loungeTheme
                  ? 'rounded-2xl bg-[#E6D7B8] border border-[#263D35]/35 p-6 space-y-4 text-center'
                  : 'rounded-2xl bg-[#18181D] border border-emerald-500/40 p-6 space-y-4 text-center'
              }
            >
              <CheckCircle2
                className={`w-11 h-11 mx-auto ${
                  loungeTheme ? 'text-[#263D35]' : 'text-emerald-400'
                }`}
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h3
                  className={`font-display text-2xl font-bold ${
                    loungeTheme ? 'text-[#263D35]' : 'text-white'
                  }`}
                >
                  {t.cart.orderSentTitle}
                </h3>
                <p className={`text-sm ${loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'}`}>
                  {t.cart.orderSentBody}
                </p>
              </div>

              <div
                className={
                  loungeTheme
                    ? 'rounded-xl bg-[#F0E5D0] border border-[#71877D]/45 p-4 text-start space-y-2'
                    : 'rounded-xl bg-zinc-900 border border-zinc-800 p-4 text-start space-y-2'
                }
              >
                <p
                  className={`text-xs font-bold tracking-wide uppercase ${
                    loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                  }`}
                >
                  {t.tracking.tableBadgePrefix} {submittedOrder.tableNumber}
                </p>
                <ul className="space-y-1 text-xs">
                  {submittedOrder.items.map((line, idx) => (
                    <li
                      key={`${line.itemId}-${idx}`}
                      className={`flex items-center justify-between gap-2 ${
                        loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-200'
                      }`}
                    >
                      <span>
                        {line.quantity} × {pickField('menu_item', line.itemId, 'name', line.name, restaurant.id)}
                      </span>
                      <span dir="ltr" className="font-mono tabular-nums">
                        {formatFC(line.lineTotalFc)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div
                  className={`pt-2 border-t flex items-center justify-between text-sm font-bold ${
                    loungeTheme
                      ? 'border-[#71877D]/35 text-[#263D35]'
                      : 'border-zinc-800 text-white'
                  }`}
                >
                  <span>{t.tracking.totalLabel}</span>
                  <span dir="ltr" className="font-mono tabular-nums">
                    {formatFC(submittedOrder.totalFc)}
                  </span>
                </div>
              </div>

              {submittedOrder.trackingToken && onOrderPlaced && (
                <button
                  type="button"
                  onClick={() => onOrderPlaced(submittedOrder)}
                  style={
                    loungeTheme
                      ? undefined
                      : { backgroundColor: restaurant.primaryColor || '#DC2626' }
                  }
                  className={
                    loungeTheme
                      ? 'w-full min-h-[44px] px-4 rounded-xl bg-[#263D35] hover:bg-[#1D3029] text-sm font-semibold text-[#F0E5D0] cursor-pointer'
                      : 'w-full min-h-[44px] px-4 rounded-xl text-sm font-semibold text-white hover:opacity-90 cursor-pointer'
                  }
                >
                  {t.cart.trackOrderBtn}
                </button>
              )}

              <button
                type="button"
                onClick={() => setSubmittedOrder(null)}
                className={
                  loungeTheme
                    ? 'w-full min-h-[44px] px-4 rounded-xl bg-[#F0E5D0] hover:bg-[#D6C5A2] border border-[#71877D]/55 text-sm font-semibold text-[#263D35] cursor-pointer'
                    : 'w-full min-h-[44px] px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-sm font-semibold text-zinc-200 cursor-pointer'
                }
              >
                {t.cart.orderNewBtn}
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="text-center py-16 px-4">
              <ShoppingBag
                className={`w-10 h-10 mx-auto mb-3 ${
                  loungeTheme ? 'text-[#71877D]' : 'text-zinc-600'
                }`}
                aria-hidden="true"
              />
              <h3
                className={`text-lg font-semibold ${
                  loungeTheme ? 'text-[#263D35]' : 'text-white'
                }`}
              >
                {t.cart.emptyTitle}
              </h3>
              <p className={`mt-1.5 text-sm ${loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-400'}`}>
                {t.cart.emptyBody}
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {items.map(({ item, quantity, note }) => (
                  <div
                    key={item.id}
                    className={
                      loungeTheme
                        ? 'rounded-xl bg-[#E6D7B8] border border-[#71877D]/45 p-3.5 space-y-3'
                        : 'rounded-xl bg-[#18181D] border border-zinc-800 p-3.5 space-y-3'
                    }
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`w-16 h-12 rounded-lg overflow-hidden shrink-0 ${
                          loungeTheme ? 'bg-[#D6C5A2]' : 'bg-zinc-900'
                        }`}
                      >
                        <CulinaryImage
                          src={item.image}
                          alt={pickField('menu_item', item.id, 'name', item.name, item.restaurantId)}
                          variant="thumb"
                          width={64}
                          height={48}
                          showEmptyText={false}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <h3
                            className={`text-sm font-semibold leading-snug ${
                              loungeTheme ? 'text-[#263D35]' : 'text-white'
                            }`}
                          >
                            {pickField('menu_item', item.id, 'name', item.name, item.restaurantId)}
                          </h3>
                          <button
                            type="button"
                            onClick={() => removeFromCart(restaurant.id, item.id)}
                            aria-label={t.cart.remove}
                            className={`p-1 cursor-pointer ${
                              loungeTheme
                                ? 'text-[#543D2E] hover:text-[#7C2D12]'
                                : 'text-zinc-500 hover:text-red-400'
                            }`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <p
                          dir="ltr"
                          className={`mt-1 font-mono text-xs font-semibold tabular-nums text-start ${
                            loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                          }`}
                        >
                          {formatFC(item.priceFC * quantity)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <div
                        className={
                          loungeTheme
                            ? 'inline-flex items-center rounded-lg bg-[#F0E5D0] border border-[#71877D]/55'
                            : 'inline-flex items-center rounded-lg bg-zinc-900 border border-zinc-800'
                        }
                      >
                        <button
                          type="button"
                          onClick={() => updateQuantity(restaurant.id, item.id, -1)}
                          aria-label={t.cart.decreaseQty}
                          className={`min-h-[38px] min-w-[38px] flex items-center justify-center cursor-pointer ${
                            loungeTheme
                              ? 'text-[#263D35] hover:bg-[#D6C5A2]/50 rounded-s-lg'
                              : 'text-zinc-300 hover:text-white'
                          }`}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span
                          className={`px-3 font-mono text-sm font-semibold tabular-nums ${
                            loungeTheme ? 'text-[#263D35]' : 'text-white'
                          }`}
                        >
                          {quantity}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateQuantity(restaurant.id, item.id, 1)}
                          aria-label={t.cart.increaseQty}
                          className={`min-h-[38px] min-w-[38px] flex items-center justify-center cursor-pointer ${
                            loungeTheme
                              ? 'text-[#263D35] hover:bg-[#D6C5A2]/50 rounded-e-lg'
                              : 'text-zinc-300 hover:text-white'
                          }`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <input
                        type="text"
                        value={note || ''}
                        onChange={(e) => updateItemNote(restaurant.id, item.id, e.target.value)}
                        placeholder={t.menu.itemNotePlaceholder}
                        className={
                          loungeTheme
                            ? 'flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg bg-[#F0E5D0] border border-[#71877D]/55 text-base sm:text-xs text-[#263D35] placeholder:text-[#543D2E]/75 focus:outline-none focus:border-[#263D35]'
                            : 'flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg bg-zinc-900 border border-zinc-800 text-base sm:text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-orange-500'
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>

              {orderEnabled ? (
                <div
                  className={`pt-3 border-t space-y-3 ${
                    loungeTheme ? 'border-[#71877D]/35' : 'border-zinc-800/80'
                  }`}
                >
                  <div>
                    <label
                      htmlFor="order-table-number"
                      className={`block text-xs font-semibold mb-1.5 ${
                        loungeTheme ? 'text-[#263D35]' : 'text-zinc-300'
                      }`}
                    >
                      {t.cart.tableNumberLabel} *
                    </label>
                    <input
                      ref={tableInputRef}
                      id="order-table-number"
                      type="text"
                      required
                      maxLength={40}
                      value={tableNumber}
                      onChange={(e) => {
                        setOrderError(null);
                        setTableNumber(restaurant.id, e.target.value);
                      }}
                      placeholder={t.cart.tableNumberPlaceholder}
                      className={
                        loungeTheme
                          ? 'w-full min-h-[44px] px-3.5 rounded-xl bg-[#E6D7B8] border border-[#71877D]/55 text-base sm:text-sm font-semibold text-[#263D35] placeholder:text-[#543D2E]/75 focus:outline-none focus:border-[#263D35]'
                          : 'w-full min-h-[44px] px-3.5 rounded-xl bg-[#18181D] border border-zinc-800 text-base sm:text-sm font-semibold text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500'
                      }
                    />
                  </div>

                  {orderError && (
                    <div
                      role="alert"
                      className={
                        loungeTheme
                          ? 'rounded-xl bg-[#7C2D12]/10 border border-[#7C2D12]/40 px-3.5 py-2.5 text-xs text-[#7C2D12] flex items-start gap-2'
                          : 'rounded-xl bg-red-950/60 border border-red-700/60 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2'
                      }
                    >
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{orderError}</span>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {/* General Order Remarks (preserved for other restaurants) */}
                  <div className="pt-3 border-t border-zinc-800/80">
                    <label
                      htmlFor="order-remarks"
                      className="block text-xs font-semibold mb-1.5 text-zinc-300"
                    >
                      {t.cart.orderNotesLabel}
                    </label>
                    <textarea
                      id="order-remarks"
                      rows={2}
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(restaurant.id, e.target.value)}
                      placeholder={t.cart.orderNotesPlaceholder}
                      className="w-full p-3 rounded-xl bg-[#18181D] border border-zinc-800 text-base sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500"
                    />
                  </div>

                  {/* Honest No-Live-Receiver Notice (preserved for other restaurants) */}
                  <div className="rounded-xl bg-zinc-900/90 border border-orange-500/35 p-3.5 flex items-start gap-2.5 text-xs text-zinc-300 leading-relaxed">
                    <Info
                      className="w-4 h-4 shrink-0 mt-0.5 text-orange-400"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold text-orange-300">{t.cart.demoWarningTitle}</p>
                      <p className="mt-0.5 text-zinc-400">{t.cart.demoWarningBody}</p>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div
            className={
              loungeTheme
                ? 'px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t border-[#71877D]/45 bg-[#E6D7B8] space-y-3'
                : 'px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] border-t border-zinc-800 bg-[#0D0D10] space-y-3'
            }
          >
            <div className="flex items-center justify-between">
              <span
                className={`text-sm font-medium ${
                  loungeTheme ? 'text-[#3E2A1E]' : 'text-zinc-300'
                }`}
              >
                {t.cart.totalLabel}
              </span>
              <span
                dir="ltr"
                className={`font-mono text-2xl font-bold tabular-nums ${
                  loungeTheme ? 'text-[#263D35]' : 'text-orange-400'
                }`}
              >
                {formatFC(totalFC)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => clearCart(restaurant.id)}
                className={
                  loungeTheme
                    ? 'min-h-[44px] px-3 rounded-lg bg-[#F0E5D0] hover:bg-[#D6C5A2] border border-[#71877D]/55 text-xs sm:text-sm font-medium text-[#263D35] cursor-pointer'
                    : 'min-h-[44px] px-3 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs sm:text-sm font-medium text-zinc-300 cursor-pointer'
                }
              >
                {t.cart.clearCart}
              </button>

              {orderEnabled ? (
                <button
                  type="button"
                  disabled={submittingOrder}
                  onClick={handlePlaceOrder}
                  style={
                    loungeTheme
                      ? undefined
                      : { backgroundColor: restaurant.primaryColor || '#DC2626' }
                  }
                  className={
                    loungeTheme
                      ? 'inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-lg bg-[#263D35] hover:bg-[#1D3029] disabled:opacity-60 text-xs sm:text-sm font-semibold text-[#F0E5D0] transition-colors cursor-pointer'
                      : 'inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-lg disabled:opacity-60 text-xs sm:text-sm font-semibold text-white hover:opacity-90 transition-opacity cursor-pointer'
                  }
                >
                  <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {submittingOrder ? t.cart.placingOrderBtn : t.cart.placeOrderBtn}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCopySummary}
                  style={
                    loungeTheme
                      ? undefined
                      : { backgroundColor: restaurant.primaryColor || '#DC2626' }
                  }
                  className={
                    loungeTheme
                      ? 'inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-lg bg-[#263D35] hover:bg-[#1D3029] text-xs sm:text-sm font-semibold text-[#F0E5D0] transition-colors cursor-pointer'
                      : 'inline-flex items-center justify-center gap-2 min-h-[44px] px-3 rounded-lg text-xs sm:text-sm font-semibold text-white hover:opacity-90 transition-opacity cursor-pointer'
                  }
                >
                  {copiedSummary ? (
                    <>
                      <Check className="w-4 h-4" aria-hidden="true" />
                      <span>{t.cart.summaryCopied}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" aria-hidden="true" />
                      <span>{t.cart.copySummary}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
