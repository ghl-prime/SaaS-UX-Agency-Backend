import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

export const SERVICE_STATUSES = ['published', 'draft'] as const;

const text = { type: String, default: '' };
/** Headings break after the first part from tablet size up. */
const twoLines = { type: [String], default: () => ['', ''] };
const point = new Schema({ title: text, text }, { _id: false });

/** One page made from the shared service template, plus how the service is listed elsewhere. */
const serviceSchema = new Schema(
  {
    /** URL segment for /services/[slug]. */
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    /** Key of this page's record in the SEO collection. Never changes, so the slug can. */
    seoKey: { type: String, required: true, unique: true },
    /** Used in the menu, cards and breadcrumbs. */
    name: { type: String, required: true, trim: true },
    status: { type: String, enum: SERVICE_STATUSES, default: 'draft', index: true },
    order: { type: Number, default: 0, index: true },
    showInMenu: { type: Boolean, default: true },
    /** Card in "What We Do" on the home page. */
    home: { show: { type: Boolean, default: true }, description: text, tags: { type: [String], default: [] }, image: text },
    /** Row in "What We Do" on the Services page. Empty fields use the home card's. */
    list: { show: { type: Boolean, default: true }, eyebrow: text, description: text, tags: { type: [String], default: [] }, image: text },
    hero: { badge: text, title: twoLines, text, cta: text, secondary: text, secondaryHref: text },
    problems: { title: twoLines, text, items: { type: [point], default: [] } },
    capabilities: {
      title: twoLines,
      text,
      items: { type: [new Schema({ title: text, text, image: text, alt: text }, { _id: false })], default: [] },
    },
    process: { title: twoLines, text, steps: { type: [new Schema({ title: text, text, detail: text }, { _id: false })], default: [] } },
    projects: { badge: text, title: twoLines, text },
    /** Empty: the page shows the site's general questions. */
    faqs: { type: [new Schema({ question: text, answer: text }, { _id: false })], default: [] },
    /** Closing green band. Empty fields use the site's wording. */
    cta: { title: text, text },
    /** `{ [field]: { src, alt } }`: images as they were before Page Images replaced them, for "Restore". */
    originalImages: { type: Schema.Types.Mixed, default: undefined },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  },
  { timestamps: true, minimize: false },
);

export type ServiceRecord = InferSchemaType<typeof serviceSchema> & { _id: Types.ObjectId; createdAt?: Date; updatedAt?: Date };
export const ServiceModel = model('Service', serviceSchema);
