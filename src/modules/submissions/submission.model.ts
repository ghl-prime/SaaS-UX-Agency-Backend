import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

export const SUBMISSION_STATUSES = ['new', 'read', 'replied', 'archived', 'spam'] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

const delivery = new Schema(
  {
    status: { type: String, enum: ['sent', 'failed', 'skipped', 'pending'], default: 'pending' },
    error: { type: String, default: '' },
    at: { type: Date },
  },
  { _id: false },
);

const webhookDelivery = new Schema(
  {
    webhookId: String,
    name: String,
    url: String,
    ok: Boolean,
    statusCode: Number,
    error: { type: String, default: '' },
    durationMs: Number,
    at: Date,
  },
  { _id: false },
);

const reply = new Schema(
  {
    subject: { type: String, required: true },
    message: { type: String, required: true },
    sentBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    sentByName: String,
    emailed: { type: Boolean, default: false },
    error: { type: String, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

/** One website form submission (the Contact page "project brief"), with what happened to it. */
const submissionSchema = new Schema(
  {
    form: { type: String, default: 'contact', index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    company: { type: String, trim: true, default: '' },
    message: { type: String, default: '' },
    services: { type: [String], default: [] },
    meta: {
      ip: { type: String, default: '' },
      userAgent: { type: String, default: '' },
      referrer: { type: String, default: '' },
      pageUrl: { type: String, default: '' },
    },
    status: { type: String, enum: SUBMISSION_STATUSES, default: 'new', index: true },
    starred: { type: Boolean, default: false },
    /** Internal note, never sent to the visitor. */
    notes: { type: String, default: '' },
    readAt: { type: Date },
    replies: { type: [reply], default: [] },
    deliveries: {
      adminEmail: { type: delivery, default: () => ({}) },
      autoReply: { type: delivery, default: () => ({}) },
      webhooks: { type: [webhookDelivery], default: [] },
    },
  },
  { timestamps: true },
);

submissionSchema.index({ createdAt: -1 });
submissionSchema.index({ name: 'text', email: 'text', company: 'text', message: 'text' });

export type SubmissionRecord = InferSchemaType<typeof submissionSchema> & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date };
export const SubmissionModel = model('Submission', submissionSchema);
