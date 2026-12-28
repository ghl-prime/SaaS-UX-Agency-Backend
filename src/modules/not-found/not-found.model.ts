import { Schema, model } from 'mongoose';

/**
 * 404 monitor: one document per missing URL; repeat visits raise `hits`.
 * `referrer` and `userAgent` are only filled in advanced mode. No IP address is stored.
 */
const notFoundLogSchema = new Schema(
  {
    uri: { type: String, required: true, unique: true, trim: true },
    hits: { type: Number, default: 0, required: true },
    referrer: { type: String, default: '', trim: true },
    userAgent: { type: String, default: '', trim: true },
    isResolved: { type: Boolean, default: false, index: true, required: true },
    /** The rule created from this entry; empty when it was marked resolved by hand. */
    resolvedRedirect: { type: Schema.Types.ObjectId, ref: 'Redirect', default: null },
    lastAccessedAt: { type: Date, default: Date.now, required: true },
  },
  { timestamps: true },
);
notFoundLogSchema.index({ lastAccessedAt: -1 });
notFoundLogSchema.index({ hits: -1 });

export const NotFoundLogModel = model('NotFoundLog', notFoundLogSchema);
