import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * One page view on the website, for Admin → Visitors.
 *
 * People are counted by a small script on the pages (so cached pages still
 * count); bots are reported by the website server, because crawlers don't run
 * scripts. Location comes from the headers Cloudflare or Vercel add. IP
 * addresses are always stored without their last part. Rows older than the
 * retention period are deleted.
 */
const str = (max: number) => ({ type: String, default: '', trim: true, maxlength: max });

const visitSchema = new Schema(
  {
    visitorId: str(64),
    sessionId: str(64),
    kind: { type: String, enum: ['human', 'bot'], default: 'human' },
    path: str(500),
    title: str(300),
    referrer: str(500),
    referrerHost: str(200),
    source: str(120),
    sourceType: str(20),
    utmSource: str(120),
    utmMedium: str(120),
    utmCampaign: str(200),
    utmTerm: str(200),
    utmContent: str(200),
    /** Always masked: 203.0.113.0, never 203.0.113.42. */
    ip: str(64),
    country: str(4),
    city: str(120),
    /** For the US this is always the full state name. */
    region: str(120),
    regionCode: str(10),
    continent: str(4),
    postalCode: str(20),
    timezone: str(64),
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    device: str(16),
    browser: str(60),
    browserVersion: str(20),
    os: str(40),
    osVersion: str(20),
    botName: str(120),
    botCategory: str(16),
    userAgent: str(400),
    screen: str(20),
    language: str(20),
    /** Seconds on the page, filled in when the visitor leaves it. */
    duration: { type: Number, default: 0 },
    /** First page of a visit: its landing page and its real source. */
    isEntry: { type: Boolean, default: false },
    /** First visit from this browser. */
    isNewVisitor: { type: Boolean, default: false },
    /** The visit sent a website form. */
    converted: { type: Boolean, default: false },
    /** Set on the page view where the form was sent: which form, and when. */
    leadForm: str(40),
    leadAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false },
);

visitSchema.index({ createdAt: -1 });
visitSchema.index({ kind: 1, createdAt: -1 });
visitSchema.index({ sessionId: 1, createdAt: 1 });
visitSchema.index({ visitorId: 1, createdAt: 1 });
visitSchema.index({ country: 1, region: 1, createdAt: -1 });

export type Visit = InferSchemaType<typeof visitSchema>;
export const VisitModel = model('Visit', visitSchema);
