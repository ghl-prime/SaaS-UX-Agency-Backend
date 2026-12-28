import fs from 'node:fs/promises';
import { env } from '../../config/env.js';
import { SeoModel } from '../seo/seo.model.js';
import { ServiceModel } from './service.model.js';

type SeedService = { slug: string; seoKey: string; seo: { title: string; description: string }; [k: string]: unknown };

/**
 * First run only: import the service pages that used to be written in code.
 * Their SEO records keep any edits made in Admin → SEO. Afterwards services are
 * edited in the admin (Services).
 */
export async function seedServices(): Promise<{ imported: number }> {
  if ((await ServiceModel.estimatedDocumentCount()) > 0) return { imported: 0 };

  let list: SeedService[];
  try {
    list = (JSON.parse(await fs.readFile(env.servicesSeedFile, 'utf8')) as { services?: SeedService[] }).services ?? [];
  } catch {
    console.warn(`No service seed file at ${env.servicesSeedFile}; starting with no services`);
    return { imported: 0 };
  }
  if (!list.length) return { imported: 0 };

  await ServiceModel.insertMany(list.map(({ seo: _seo, ...s }, order) => ({ ...s, order, status: 'published' })));
  const now = new Date();
  for (const { seoKey, seo } of list) {
    await SeoModel.updateOne({ key: seoKey }, { $setOnInsert: { key: seoKey, ...seo, createdAt: now, updatedAt: now } }, { upsert: true, timestamps: false });
  }
  return { imported: list.length };
}
