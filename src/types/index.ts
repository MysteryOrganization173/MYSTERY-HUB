import type { WebsiteComposition } from '../config/websiteBuilder.js';
export type NetworkId = 'mtn' | 'telecel' | 'airteltigo';

export interface NetworkInfo {
  id: NetworkId;
  name: string;
  tagline: string;
  brandColor: string;
  badgeBg: string;
  textColor: string;
  momoName: string;
  prefixes: string[]; // e.g. ['024', '054', '055', '059']
}

export type BundleValidity = 'Unspecified' | 'Daily' | 'Weekly' | 'Monthly' | 'Non-Expiry';

export interface DataBundle {
  id: string;
  network: NetworkId;
  dataAmount: string; // e.g., '1GB', '2.5GB', 'GH₵10 Airtime'
  dataBytesValue: number; // in MB for sorting, 0 for airtime
  validity: string; // e.g., '7 Days', '30 Days', 'No Expiry', 'Direct Credit'
  validityCategory: BundleValidity;
  priceGhc: number; // editable price or total in Ghanaian Cedis
  /** Direct catalogue only, while a server campaign lowers this bundle: its standard price before the campaign. */
  standardPriceGhc?: number;
  priceCampaign?: { label: string; stacksWithWelcome: boolean };
  isPopular?: boolean;
  isBestValue?: boolean;
  description?: string;
  serviceType?: 'data' | 'airtime' | 'instant_bundle';
  category?: string;
  restrictionNote?: string;
  faceValueGhc?: number;
  serviceFeeGhc?: number;
  estimatedTotalGhc?: number;
  networkReferencePriceGhc?: number;
  savingsOnProductGhc?: number;
  packageId?: string;
  isFlexi?: boolean;
  minAmountGhc?: number;
  maxAmountGhc?: number;
}

export type OrderStatus = 'placed' | 'verifying' | 'processing' | 'delivered' | 'failed';

export type PaymentMethod = 'wallet' | 'paystack' | 'momo' | 'card' | 'bank';

export interface OrderRecord {
  id: string; // Local client ID e.g. MH1234567
  publicReference?: string; // Real authoritative backend reference e.g. MH-20260930-592025
  serverReference?: string; // Alias for backward compatibility
  serviceType?: 'data' | 'airtime' | 'instant_bundle' | 'marketplace' | 'afa' | 'results_checker';
  bundle: DataBundle;
  recipientPhone: string;
  buyerRecipientVisible?: boolean; // Presentation only: direct checkout or authenticated account Orders.
  journey?: 'direct_checkout' | 'account'; // Presentation only: first-party origin; reference lookups leave it unset.
  ownerUserId?: string; // Device records only: the signed-in account that bought it on this device, if any.
  network: NetworkId;
  paymentMethod: PaymentMethod;
  commercialPricing?: {regularMinor:number;discountMinor:number;paidMinor:number;standardMinor?:number};
  amountGhc: number;
  faceValueGhc?: number;
  serviceFeeGhc?: number;
  status: OrderStatus;
  manualReview?: boolean;
  customerResolution?:import('../../server/types/orderResolution').CustomerResolution;
  paymentBasis?:'complimentary'|'operator_recorded';
  delayedStatus?:import('../../shared/paidDelayedOrders').DelayedCustomerStatus;
  marketplaceStatus?: string | null; // Presentation only: Marketplace fulfilment stage from the server.
  deliveredAt?: string | null; // Server delivery time, when reported.
  serverStatus?: string; // Raw backend status e.g. 'refund_pending', 'delivered'
  statusMessage?: string; // Customer-friendly status message (e.g. for refund pending)
  paymentReference?: string;
  createdAt: string;
  updatedAt: string;
}

export type TemplateCategory =
  | 'all'
  | 'construction'
  | 'restaurant'
  | 'fashion'
  | 'beauty'
  | 'church'
  | 'services'
  | 'portfolio'
  | 'retail'
  | 'realestate'
  | 'hotel'
  | 'education'
  | 'agency';

export type TemplateLayoutType =
  | 'construction'
  | 'restaurant'
  | 'salon'
  | 'realestate'
  | 'portfolio'
  | 'agency'
  | 'hotel'
  | 'education'
  | 'ecommerce'
  | 'church'
  | 'fashion'
  | 'services'
  | 'reseller'
  | 'nightkitchen'
  | 'boutique'
  | 'blank';

export interface SiteSocialLinks {
  instagram?: string;
  facebook?: string;
  tiktok?: string;
}

export interface SiteContent {
  /** Captured starter generation; absent on legacy websites. */
  starterVersion?: number;
  layoutMode?: 'template' | 'sections';
  composition?: WebsiteComposition;
  businessName: string;
  tagline: string;
  aboutText: string;
  location: string;
  phone: string;
  whatsapp: string;
  email: string;
  heroImage: string;
  logoUrl?: string;
  ctaLabel: string;
  ctaTarget: string;
  social?: SiteSocialLinks;
  items?: TemplateItem[];
  stats?: Array<{ label: string; value: string }>;
  features?: string[];
  /** Owner wording for a designed template's headings and labels, keyed `${layout}.${slot}`. */
  copy?: Record<string, string>;
  /** V5 additive fields. All optional; absent on older websites. */
  hours?: import('../config/websiteContentV5.js').WebsiteHours;
  policies?: import('../config/websiteContentV5.js').WebsitePolicies;
  sections?: import('../config/websiteContentV5.js').WebsiteSectionLayout;
  imageMeta?: import('../config/websiteContentV5.js').WebsiteImageMeta;
  gallery?: string[];
  /** Data stores: up to six bundle ids the owner features first. */
  pinnedBundles?: string[];
  /** V7.1: the design's chosen style (see websiteStyleVariants). Absent: the design's original look. */
  styleVariant?: string;
}

export interface SiteSettings {
  primaryColor: string;
  accentColor: string;
  backgroundColor?: string;
  fontFamily?: string;
  borderRadius?: string;
}

export interface WebsitePublishedSnapshot {
  version: 1; templateId: string; name: string; content: SiteContent; settings: SiteSettings;
  draftUpdatedAt: string; publishedAt: string | null;
}
export interface WebsiteSiteRecord {
  id: string;
  user_id: string;
  template_id: string;
  name: string;
  slug: string;
  status: 'draft' | 'published' | 'archived';
  published_snapshot_json?: WebsitePublishedSnapshot | null;
  content_json: SiteContent;
  settings_json: SiteSettings;
  created_at: string;
  updated_at: string;
  published_at?: string | null;
}

export interface PublicWebsiteSite {
  showAttribution?: boolean;
  id: string;
  template_id: string;
  name: string;
  slug: string;
  content: SiteContent;
  settings: SiteSettings;
  published_at?: string | null;
}

export interface TemplateColorScheme {
  primary: string;
  secondary: string;
  background: string;
  surface: string;
  text: string;
  mutedText: string;
  accent: string;
  border: string;
}

export interface TemplateItem {
  /** Owner draft only. Explicit review is required before publication. */
  isExample?: boolean;
  id?: string;
  name: string;
  price?: string;
  category?: string;
  desc?: string;
  image?: string;
  tag?: string;
  specs?: string[];
  rating?: number;
  /** V5 additive item fields. */
  images?: string[];
  label?: string;
  pinned?: boolean;
  alt?: string;
  focal?: { x: number; y: number };
  options?: string[];
}

export interface WebsiteTemplate {
  /** Designs for the same kind of business share content when switching (defaults to layoutType). */
  contentFamily?: string;
  /** Owner-only preview context; never persisted in website content. */
  previewSiteId?: string;
  priority?: number;
  integrations?: readonly { id: string; label: string; status: "upcoming" }[];
  composition?: WebsiteComposition;
  siteContent?: Partial<SiteContent>;
  id: string;
  title: string;
  category: TemplateCategory;
  categoryLabel: string;
  description: string;
  industry: string;
  features: string[];
  accentColor: string;
  demoBusinessName: string;
  demoHeroTagline: string;
  demoSubtext: string;
  previewImageUrl?: string;
  isFreeTier: boolean;
  layoutType?: TemplateLayoutType;
  colorScheme?: TemplateColorScheme;
  heroImage?: string;
  galleryImages?: string[];
  items?: TemplateItem[];
  stats?: Array<{ label: string; value: string }>;
  testimonials?: Array<{ quote: string; author: string; role?: string }>;
  badgeText?: string;
  location?: string;
  hoursOrContact?: string;
}

export type ServiceStatus = 'active' | 'coming_soon' | 'beta';

export interface DigitalService {
  id: string;
  title: string;
  category: string;
  description: string;
  status: ServiceStatus;
  iconName: string;
  accentColor: string;
  targetPage?: 'creative' | 'wallet' | 'data' | 'website' | 'marketplace' | 'services' | 'about' | 'afa' | 'earn';
  /** Data page mode to open with (Airtime shares the Data page). */
  dataMode?: 'data' | 'airtime';
  /** Short line for the compact phone tile of a featured service. */
  tagline?: string;
  /** Extra words people search with (e.g. "light bill" for ECG). */
  keywords?: string[];
  artworkUrl?: string;
}

export type ActivePage = 'checkers' | 'creative' | 'wallet' | 'home' | 'data' | 'website' | 'business' | 'marketplace' | 'services' | 'about' | 'help' | 'orders' | 'admin' | 'earn' | 'afa' | 'app' | 'editor';

export type MarketplaceAvailability = 'available' | 'check_availability' | 'limited' | 'coming_soon';

export type MarketplaceCategory =
  | 'all'
  | 'laptops_computers'
  | 'phones_accessories'
  | 'ai_productivity'
  | 'creator_tools'
  | 'business_software'
  | 'digital_products'
  | 'business_essentials'
  | (string & {});

export interface MarketplacePickupLocation {
  id: string;
  name: string;
  city: string;
  area: string;
  addressOrLandmark?: string;
  phone?: string;
  active: boolean;
}

export interface MarketplaceProductVariant {
  id: string;
  name: string;
  priceMinor: number;
  priceGhc: number;
  active: boolean;
}

export type MarketplaceProductKind = 'physical' | 'digital' | 'service';
export type MarketplaceFulfilmentMode = 'pickup' | 'delivery' | 'both' | 'digital_delivery' | 'manual_activation' | 'inquiry_only';

export interface MarketplaceProduct {
  productKind?: MarketplaceProductKind;
  fulfilmentNote?: string;
  fulfilmentIdentifierLabel?: string;
  fulfilmentIdentifierPlaceholder?: string;
  fulfilmentIdentifierRequired?: boolean;
  adminNote?: string;
  readiness?: { blockers: string[]; warnings: string[]; ready: boolean };
  id: string;
  slug: string;
  name: string;
  category: MarketplaceCategory;
  categoryLabel: string;
  tagline: string;
  description: string;
  priceDisplay: string; // e.g. "GH₵ 3,900", "From GH₵ 6,800", "Request Quote"
  priceType: 'fixed' | 'starting_at' | 'quote';
  priceMinor?: number | null;
  priceGhc?: number | null;
  availability: MarketplaceAvailability;
  availabilityLabel: string;
  featured?: boolean;
  type?: 'hardware' | 'software' | 'digital_tool' | 'essential';
  badge?: string;
  imageUrl?: string;
  imageAlt?: string;
  galleryUrls?: string[];
  /** Optional admin framing of the main photo; absent means automatic framing. */
  imageFraming?: import('../../shared/marketplaceImageFraming').ImageFraming;
  highlights: string[];
  specs?: Array<{ label: string; value: string }>;
  iconName?: string;
  accentColor?: string;
  published?: boolean;
  archived?: boolean;
  sortOrder?: number;
  referralRewardMinor?: number | null;
  referralRewardGhc?: number | null;
  purchaseEnabled?: boolean;
  fulfilmentMode?: MarketplaceFulfilmentMode;
  pickupLocations?: MarketplacePickupLocation[];
  deliveryAvailable?: boolean;
  deliveryNote?: string;
  purchaseNote?: string;
  paymentRequiredBeforeDelivery?: boolean;
  variants?: MarketplaceProductVariant[];
  createdAt?: string;
  updatedAt?: string;
}

export interface SafeEditorAiContext {
  experienceMode: 'website_editor';
  templateId: string;
  templateName: string;
  siteStatus: 'draft' | 'published';
  activeEditorSection: string;
  previewDevice: 'desktop' | 'tablet' | 'mobile';
  hasUnsavedChanges: boolean;
}



/** The All Settings areas of the website editor. */
export type WebsiteEditorSection = 'business' | 'contact' | 'items' | 'hours' | 'branding' | 'media' | 'sections' | 'bundles' | 'cta' | 'social' | 'history';
