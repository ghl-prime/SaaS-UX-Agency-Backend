import type { ImageMap, ImageSource } from '../content/content-images.js';
import type { ServiceRecord } from './service.model.js';

export const SERVICE_IMAGE_FIELD = /^(home|list|capability-([1-9]|1[0-2]))$/;

export const serviceImages: ImageSource<ServiceRecord> = {
  pathsOf(field) {
    if (field === 'home' || field === 'list') return { src: `${field}.image` };
    const base = `capabilities.items.${Number(field.split('-')[1]) - 1}`;
    return { src: `${base}.image`, alt: `${base}.alt` };
  },
  /** `list` may be empty: the Services page then uses `home`. */
  imagesOf(s) {
    const out: ImageMap = new Map();
    if (s.home?.image) out.set('home', { src: s.home.image, alt: '' });
    out.set('list', { src: s.list?.image ?? '', alt: '' });
    s.capabilities?.items?.forEach((c, i) => {
      if (c.image) out.set(`capability-${i + 1}`, { src: c.image, alt: c.alt ?? '' });
    });
    return out;
  },
};
