import React, { createContext, useContext, useEffect, useState } from 'react';
import { CartItem, MenuItem } from '../types/menu';

const CART_STORAGE_KEY = 'smartmenu_qr_carts_v1';

interface StoredCartData {
  items: CartItem[];
  orderNotes: string;
  tableNumber: string;
}

type CartMap = Record<string, StoredCartData>;

interface CartContextValue {
  getCart: (restaurantId: string) => StoredCartData;
  addToCart: (restaurantId: string, item: MenuItem, quantity?: number, note?: string) => void;
  updateQuantity: (restaurantId: string, itemId: string, delta: number) => void;
  updateItemNote: (restaurantId: string, itemId: string, note: string) => void;
  removeFromCart: (restaurantId: string, itemId: string) => void;
  setOrderNotes: (restaurantId: string, notes: string) => void;
  setTableNumber: (restaurantId: string, tableNumber: string) => void;
  clearCart: (restaurantId: string) => void;
}

const CartContext = createContext<CartContextValue | undefined>(undefined);

const EMPTY_CART: StoredCartData = { items: [], orderNotes: '', tableNumber: '' };

function normalizeCartEntry(raw: Partial<StoredCartData> | undefined): StoredCartData {
  return {
    items: Array.isArray(raw?.items) ? raw.items : [],
    orderNotes: typeof raw?.orderNotes === 'string' ? raw.orderNotes : '',
    tableNumber: typeof raw?.tableNumber === 'string' ? raw.tableNumber : '',
  };
}

function loadInitialCarts(): CartMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CART_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, Partial<StoredCartData>>;
      const normalized: CartMap = {};
      for (const [k, v] of Object.entries(parsed || {})) {
        normalized[k] = normalizeCartEntry(v);
      }
      return normalized;
    }
  } catch {
    // Ignore storage read issues
  }
  return {};
}

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [carts, setCarts] = useState<CartMap>(loadInitialCarts);

  useEffect(() => {
    try {
      window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(carts));
    } catch {
      // Ignore storage quota issues
    }
  }, [carts]);

  const getCart = (restaurantId: string): StoredCartData =>
    carts[restaurantId] ? normalizeCartEntry(carts[restaurantId]) : EMPTY_CART;

  const addToCart = (
    restaurantId: string,
    item: MenuItem,
    quantity = 1,
    note?: string
  ) => {
    setCarts((prev) => {
      const current = normalizeCartEntry(prev[restaurantId]);
      const existingIndex = current.items.findIndex((c) => c.item.id === item.id);
      let nextItems: CartItem[];
      if (existingIndex >= 0) {
        nextItems = current.items.map((c, idx) =>
          idx === existingIndex
            ? {
                ...c,
                quantity: c.quantity + quantity,
                note: note !== undefined && note.trim() ? note.trim() : c.note,
              }
            : c
        );
      } else {
        nextItems = [
          ...current.items,
          { item, quantity, note: note?.trim() ? note.trim() : undefined },
        ];
      }
      return {
        ...prev,
        [restaurantId]: { ...current, items: nextItems },
      };
    });
  };

  const updateQuantity = (restaurantId: string, itemId: string, delta: number) => {
    setCarts((prev) => {
      const current = normalizeCartEntry(prev[restaurantId]);
      const nextItems = current.items
        .map((c) => (c.item.id === itemId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0);
      return {
        ...prev,
        [restaurantId]: { ...current, items: nextItems },
      };
    });
  };

  const updateItemNote = (restaurantId: string, itemId: string, note: string) => {
    setCarts((prev) => {
      const current = normalizeCartEntry(prev[restaurantId]);
      const nextItems = current.items.map((c) =>
        c.item.id === itemId ? { ...c, note } : c
      );
      return {
        ...prev,
        [restaurantId]: { ...current, items: nextItems },
      };
    });
  };

  const removeFromCart = (restaurantId: string, itemId: string) => {
    setCarts((prev) => {
      const current = normalizeCartEntry(prev[restaurantId]);
      return {
        ...prev,
        [restaurantId]: {
          ...current,
          items: current.items.filter((c) => c.item.id !== itemId),
        },
      };
    });
  };

  const setOrderNotes = (restaurantId: string, orderNotes: string) => {
    setCarts((prev) => {
      const current = normalizeCartEntry(prev[restaurantId]);
      return {
        ...prev,
        [restaurantId]: { ...current, orderNotes },
      };
    });
  };

  const setTableNumber = (restaurantId: string, tableNumber: string) => {
    setCarts((prev) => {
      const current = normalizeCartEntry(prev[restaurantId]);
      return {
        ...prev,
        [restaurantId]: { ...current, tableNumber },
      };
    });
  };

  const clearCart = (restaurantId: string) => {
    setCarts((prev) => ({
      ...prev,
      [restaurantId]: { items: [], orderNotes: '', tableNumber: '' },
    }));
  };

  return (
    <CartContext.Provider
      value={{
        getCart,
        addToCart,
        updateQuantity,
        updateItemNote,
        removeFromCart,
        setOrderNotes,
        setTableNumber,
        clearCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error('useCart must be used within CartProvider');
  }
  return ctx;
}
