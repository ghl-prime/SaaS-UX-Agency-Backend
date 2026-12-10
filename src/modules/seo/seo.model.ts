import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * SEO for the website's fixed pages, plus site-wide defaults under key `global`.
 * Case studies keep their SEO on the project document.
 */
export const SEO_PAGES = [
  {
    key: 'home',
    label: 'Home',
    path: '/',
    defaults: {
      title: 'SaaSX — Design Meets Business',
      description: 'We design intuitive digital products, clear interfaces, and consistent user journeys.',
    },
  },
  {
    key: 'works',
    label: 'Our Work',
    path: '/works',
    defaults: { title: 'Our Work — SaaSX', description: 'Explore our approach to user journeys, product interfaces, and design systems.' },
  },
  {
    key: 'about',
    label: 'About Us',
    path: '/about',
    defaults: {
      title: 'About Us — SaaSX',
      description: 'SaaSX designs intuitive, engaging, and user-friendly digital experiences that balance user needs with business goals.',
    },
  },
  {
    key: 'contact',
    label: 'Contact',
    path: '/contact',
    defaults: {
      title: 'Contact — SaaSX',
      description: 'Tell us what isn’t working or what you want to build, and we’ll prepare for a meaningful first conversation.',
    },
  },
  {
    key: 'book',
    label: 'Book a Schedule',
    path: '/book',
    defaults: {
      title: 'Book a Schedule — SaaSX',
      description: 'Pick a time that suits you for a first conversation about your product, your goals, and what needs to happen next.',
    },
  },
  {
    key: 'privacy',
    label: 'Privacy Policy',
    path: '/privacy-policy',
    defaults: { title: 'Privacy Policy — SaaSX', description: 'How SaaSX collects, uses, and protects the information you share with us.' },
  },
  {
    key: 'terms',
    label: 'Terms & Conditions',
    path: '/terms',
    defaults: { title: 'Terms & Conditions — SaaSX', description: 'The terms that apply when you use the SaaSX website and our design services.' },
  },
] as const;

/** schema.org types a page can declare (used for its WebPage JSON-LD). */
export const PAGE_SCHEMA_TYPES = ['WebPage', 'AboutPage', 'ContactPage', 'CollectionPage', 'FAQPage', 'ItemPage', 'ProfilePage'] as const;
/** Sensible schema.org type per page when none was chosen. */
export const DEFAULT_SCHEMA_TYPE: Record<string, (typeof PAGE_SCHEMA_TYPES)[number]> = { works: 'CollectionPage', about: 'AboutPage', contact: 'ContactPage' };
export const ORGANIZATION_TYPES = ['Organization', 'ProfessionalService', 'LocalBusiness', 'Corporation', 'Person'] as const;

export const SEO_KEYS = ['global', ...SEO_PAGES.map((p) => p.key)] as const;

export const GLOBAL_SEO_DEFAULTS = {
  siteName: 'SaaSX',
  siteUrl: 'http://localhost:3000',
  titleTemplate: '%s — SaaSX',
  description: 'We design intuitive digital products, clear interfaces, and consistent user journeys.',
  twitterHandle: '',
  allowIndexing: true,
  /** Branded share image shipped in public/uploads/global/og (registered in the Media Library on start). */
  ogImage: '/uploads/global/og/default-og.jpg',
  locale: 'en_US',
  themeColor: '#b4d32f',
  organization: {
    type: 'ProfessionalService',
    name: 'SaaSX',
    legalName: '',
    logo: '',
    email: '',
    phone: '',
    foundingDate: '',
    priceRange: '',
    address: { street: '', city: '', region: '', postalCode: '', country: '' },
    sameAs: [] as string[],
  },
  schema: { organization: true, website: true, breadcrumbs: true, custom: '' },
  verification: { google: '', bing: '', yandex: '', pinterest: '', facebook: '' },
  analytics: { gaId: '', gtmId: '' },
  robots: { disallow: ['/admin', '/thank-you'], maxImagePreview: 'large' },
};

const seoSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, enum: SEO_KEYS },
    // Page fields
    title: { type: String, default: '' },
    description: { type: String, default: '' },
    keywords: { type: [String], default: [] },
    ogTitle: { type: String, default: '' },
    ogDescription: { type: String, default: '' },
    ogImage: { type: String, default: '' },
    canonical: { type: String, default: '' },
    noindex: { type: Boolean, default: false },
    nofollow: { type: Boolean, default: false },
    schemaType: { type: String, default: '' },
    /** Extra JSON-LD for this page, as a JSON string (object or array). */
    jsonLd: { type: String, default: '' },
    /** Shorter name used in breadcrumbs. */
    breadcrumb: { type: String, default: '' },
    // Global-only fields
    siteName: { type: String, default: '' },
    siteUrl: { type: String, default: '' },
    titleTemplate: { type: String, default: '' },
    twitterHandle: { type: String, default: '' },
    allowIndexing: { type: Boolean, default: true },
    locale: { type: String, default: 'en_US' },
    themeColor: { type: String, default: '' },
    organization: { type: Schema.Types.Mixed, default: undefined },
    schema: { type: Schema.Types.Mixed, default: undefined },
    verification: { type: Schema.Types.Mixed, default: undefined },
    analytics: { type: Schema.Types.Mixed, default: undefined },
    robots: { type: Schema.Types.Mixed, default: undefined },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  },
  { timestamps: true, minimize: false },
);

export type SeoRecord = InferSchemaType<typeof seoSchema>;
export const SeoModel = model('Seo', seoSchema);

/** Creates missing SEO records with the metadata the site shipped with. Never overwrites edits. */
export async function ensureSeoDefaults(): Promise<void> {
  await SeoModel.updateOne({ key: 'global' }, { $setOnInsert: { key: 'global', ...GLOBAL_SEO_DEFAULTS } }, { upsert: true });
  for (const p of SEO_PAGES) {
    await SeoModel.updateOne({ key: p.key }, { $setOnInsert: { key: p.key, ...p.defaults } }, { upsert: true });
  }
}
