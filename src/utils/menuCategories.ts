import { Category, MenuItem } from '../types/menu';

/**
 * Returns the categories belonging to a given restaurant:
 * - If the restaurant defines its own restaurant-scoped categories (`restaurantId === restaurantId`),
 *   return those categories (plus any global categories that already contain items for this restaurant)
 *   so global template categories from other demo venues don't appear empty in its menu.
 * - Otherwise fall back to global categories (`!c.restaurantId`).
 */
export function getScopedCategoriesForRestaurant(
  categories: Category[],
  restaurantId: string | null | undefined,
  restaurantItems?: MenuItem[]
): Category[] {
  if (!restaurantId) return [];

  const ownCategories = categories.filter((c) => c.restaurantId === restaurantId);
  if (ownCategories.length > 0) {
    const usedGlobalIds = restaurantItems
      ? new Set(
          restaurantItems
            .filter((item) => item.restaurantId === restaurantId)
            .map((item) => item.categoryId)
        )
      : null;

    return categories
      .filter(
        (c) =>
          c.restaurantId === restaurantId ||
          (!c.restaurantId && Boolean(usedGlobalIds?.has(c.id)))
      )
      .sort((a, b) => a.order - b.order);
  }

  return categories
    .filter((c) => !c.restaurantId || c.restaurantId === restaurantId)
    .sort((a, b) => a.order - b.order);
}
