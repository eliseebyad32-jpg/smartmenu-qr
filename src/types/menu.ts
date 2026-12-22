export type Language =
  | 'fr'
  | 'en'
  | 'pt'
  | 'zh'
  | 'it'
  | 'es'
  | 'de'
  | 'hi'
  | 'ar'
  | 'nl'
  | 'sv'
  | 'ja'
  | 'tr'
  | 'ru'
  | 'sw';

export interface LocalizedText {
  fr: string;
  en: string;
}

export type TargetTranslationLanguage = Exclude<Language, 'fr' | 'en'>;

export type TranslationEntityType = 'restaurant' | 'category' | 'menu_item';

export type TranslationFieldName =
  | 'name'
  | 'description'
  | 'ingredients'
  | 'country'
  | 'address'
  | 'hours'
  | 'tagline'
  | 'demo_disclaimer';

export interface ContentTranslationRecord {
  restaurantId: string | null;
  entityType: TranslationEntityType;
  entityId: string;
  fieldName: TranslationFieldName;
  lang: TargetTranslationLanguage;
  translatedText: string;
  sourceHash: string;
  provider?: string;
  model?: string;
  updatedAt?: string;
}

export type TranslationEntryMap = Record<string, { text: string; sourceHash: string }>;

export type CategoryId = string;

export interface Category {
  id: CategoryId;
  restaurantId?: string; // undefined = global base category, string = custom restaurant category
  name: LocalizedText;
  description: LocalizedText;
  order: number;
}

export interface MenuItem {
  id: string;
  restaurantId: string;
  categoryId: CategoryId;
  name: LocalizedText;
  description: LocalizedText;
  ingredients: LocalizedText;
  priceFC: number;
  image: string;
  isAvailable: boolean;
  isPopular?: boolean;
  isSpecialty?: boolean;
  spiceLevel?: 0 | 1 | 2 | 3;
  prepMinutes?: number;
  updatedAt?: string;
}

export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  city: string;
  country: LocalizedText;
  address: LocalizedText;
  hours: LocalizedText;
  phone: string;
  tagline: LocalizedText;
  description: LocalizedText;
  demoDisclaimer: LocalizedText;
  heroImage: string;
  logoUrl?: string;
  primaryColor: string;
  secondaryColor: string;
  isActive: boolean;
  ownerId: string;
  isDemo: boolean;
  updatedAt?: string;
}

export type UserRole = 'super_admin' | 'restaurateur' | 'serveur';

export interface PlatformUser {
  id: string;
  username: string;
  name: string;
  email?: string;
  role: UserRole;
  assignedRestaurantId: string | null;
  isActive: boolean;
}

export interface CartItem {
  item: MenuItem;
  quantity: number;
  note?: string;
}

export interface RestaurantOrderLine {
  itemId: string;
  name: LocalizedText;
  quantity: number;
  unitPriceFc: number;
  lineTotalFc: number;
  note?: string;
}

export type OrderStatus =
  | 'new'
  | 'accepted'
  | 'preparing'
  | 'ready'
  | 'served'
  | 'cancelled';

export interface RestaurantOrder {
  id: string;
  restaurantId: string;
  tableNumber: string;
  items: RestaurantOrderLine[];
  totalFc: number;
  status: OrderStatus;
  statusUpdatedAt?: string | null;
  trackingToken?: string;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

export interface CustomerOrderTracking {
  id: string;
  restaurantId: string;
  restaurantName: string;
  restaurantSlug: string;
  tableNumber: string;
  items: RestaurantOrderLine[];
  totalFc: number;
  status: OrderStatus;
  statusUpdatedAt?: string | null;
  createdAt: string;
}

export type AppView = 'customer' | 'pro';
