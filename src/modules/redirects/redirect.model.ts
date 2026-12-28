import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

/** exact: whole path · contains: anywhere · start / end: prefix or suffix · regex: with `$1` groups. */
export const REDIRECT_MATCH_TYPES = ['exact', 'contains', 'start', 'end', 'regex'] as const;
export type RedirectMatchType = (typeof REDIRECT_MATCH_TYPES)[number];

/** 301 permanent, 302/307 temporary, 410 gone, 451 legal. 410 and 451 have no destination. */
export const REDIRECT_HTTP_CODES = [301, 302, 307, 410, 451] as const;
export const isGone = (code: number) => code === 410 || code === 451;

export const REDIRECT_STATUSES = ['active', 'inactive'] as const;

const sourceSchema = new Schema(
  {
    /** Tested against the incoming path; stored without the domain. */
    pattern: { type: String, required: true, trim: true },
    matchType: { type: String, enum: REDIRECT_MATCH_TYPES, default: 'exact', required: true },
    ignoreCase: { type: Boolean, default: true, required: true },
  },
  { _id: false },
);

/**
 * One document = one rule; several source patterns can share a destination.
 * The website's `proxy.ts` pulls the active rules and performs the redirect,
 * then reports hits back.
 */
const redirectSchema = new Schema(
  {
    sources: { type: [sourceSchema], required: true },
    /** `/path` or a full URL. Empty for 410/451. */
    destination: { type: String, default: '', trim: true },
    httpCode: { type: Number, enum: REDIRECT_HTTP_CODES, default: 301, required: true },
    status: { type: String, enum: REDIRECT_STATUSES, default: 'active', required: true },
    /** Carry the incoming query string over when the destination has none. */
    preserveQuery: { type: Boolean, default: false, required: true },
    hits: { type: Number, default: 0, required: true },
    lastAccessedAt: { type: Date, default: null },
    note: { type: String, default: '', trim: true, maxlength: 1000 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
  },
  { timestamps: true },
);
redirectSchema.index({ status: 1, updatedAt: -1 });
redirectSchema.index({ hits: -1 });

export type RedirectRecord = InferSchemaType<typeof redirectSchema> & { _id: Types.ObjectId };
export const RedirectModel = model('Redirect', redirectSchema);
