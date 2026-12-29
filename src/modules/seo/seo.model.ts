import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * SEO for the website's fixed pages, plus site-wide defaults under key `global`.
 * Case studies keep their SEO on the project document. Service pages have a record here too,
 * under the service's `seoKey`; their address and name come from the service.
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
    key: 'services',
    label: 'Services',
    path: '/services',
    defaults: {
      title: 'UX/UI & Product Design Services for SaaS — SaaSX',
      description:
        'UI/UX and product design for B2B SaaS and AI software: investor-ready MVPs, onboarding flows, dashboards, and developer-ready Figma design systems.',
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
    key: 'team',
    label: 'Our Team',
    path: '/team',
    defaults: {
      title: 'Our Team — SaaSX',
      description:
        'Meet the SaaSX team: creative thinkers and problem-solvers in SaaS product design, UI/UX design, user research, and digital experiences.',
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

export const GLOBAL_SEO_DEFAULTS = {
  siteName: 'SaaSX',
  siteUrl: 'http://localhost:3001',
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
    /** Representative photo of the business. */
    image: '',
    latitude: '',
    longitude: '',
    areaServed: [] as string[],
    openingHours: [] as { days: string[]; opens: string; closes: string }[],
  },
  schema: { organization: true, website: true, breadcrumbs: true, custom: '' },
  verification: { google: '', bing: '', yandex: '', pinterest: '', facebook: '' },
  analytics: { gaId: '', gtmId: '' },
  robots: { disallow: ['/admin', '/thank-you'], maxImagePreview: 'large', extra: '' },
  /** Paths left out of sitemap.xml; `*` is a wildcard. */
  sitemap: { exclusions: [] as string[] },
};

export const TWITTER_CARDS = ['', 'summary', 'summary_large_image'] as const;
export const SITEMAP_FREQUENCIES = ['', 'always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never'] as const;
export const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
/** How custom JSON-LD combines with the generated blocks. `add` is how the site has always worked. */
export const SCHEMA_STRATEGIES = ['add', 'merge', 'replace'] as const;

/** Record key of a page that is not in SEO_PAGES: /thank-you → `thank-you`, /a/b → `a--b`. */
export const keyForRoute = (route: string) => route.replace(/^\/+|\/+$/g, '').replace(/\//g, '--');

const seoSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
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
    focusKeyword: { type: String, default: '' },
    /** '' = site default. */
    maxImagePreview: { type: String, default: '' },
    twitterCard: { type: String, enum: TWITTER_CARDS, default: '' },
    schemaEnabled: { type: Boolean, default: true },
    /** '' = decided by whether `jsonLd` is filled in (records saved before this field existed). */
    schemaMode: { type: String, enum: ['', 'auto', 'custom'], default: '' },
    /** Generated block key → on/off; a missing key follows the site default. */
    schemaTypes: { type: Schema.Types.Mixed, default: undefined },
    schemaCustomStrategy: { type: String, enum: SCHEMA_STRATEGIES, default: 'add' },
    sitemapInclude: { type: Boolean, default: true },
    sitemapPriority: { type: Number, default: null },
    sitemapChangefreq: { type: String, enum: SITEMAP_FREQUENCIES, default: '' },
    // Pages added by route sync (the built-in ones are described by SEO_PAGES)
    route: { type: String, default: '' },
    label: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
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
    sitemap: { type: Schema.Types.Mixed, default: undefined },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  },
  { timestamps: true, minimize: false },
);

export type SeoRecord = InferSchemaType<typeof seoSchema>;
export const SeoModel = model('Seo', seoSchema);

/** Creates missing SEO records with the metadata the site shipped with. Never overwrites edits (or their "last updated" date). */
export async function ensureSeoDefaults(): Promise<void> {
  const now = new Date();
  const insert = (key: string, fields: object) =>
    SeoModel.updateOne({ key }, { $setOnInsert: { key, ...fields, createdAt: now, updatedAt: now } }, { upsert: true, timestamps: false });
  await insert('global', GLOBAL_SEO_DEFAULTS);
  for (const p of SEO_PAGES) await insert(p.key, p.defaults);
}
