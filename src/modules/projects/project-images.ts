import type { ImageMap, ImageSource } from '../content/content-images.js';
import type { ProjectRecord } from './project.model.js';

/** `card` is the cover on Our Work, `home` the cover on the home page. */
export const PROJECT_IMAGE_FIELD = /^(card|home|hero|overview|gallery|problem-[12]|solution|process|related-[1-6])$/;

type AnyImage = { src?: string | null; alt?: string | null } | null | undefined;

export const projectImages: ImageSource<ProjectRecord> = {
  pathsOf(field) {
    if (field === 'card') return { src: 'image' };
    if (field === 'home') return { src: 'homeImage' };
    const [name, n] = field.split('-');
    if (name === 'related') return { src: `related.${Number(n) - 1}.image` };
    const base = name === 'gallery' ? 'overview.gallery' : name === 'problem' ? `problem.images.${Number(n) - 1}` : `${name}.image`;
    return { src: `${base}.src`, alt: `${base}.alt` };
  },
  /** `home` may be empty: the home page then uses `card`. */
  imagesOf(p) {
    const out: ImageMap = new Map();
    const add = (field: string, image: AnyImage) => {
      if (image?.src) out.set(field, { src: image.src, alt: image.alt ?? '' });
    };
    add('card', { src: p.image });
    out.set('home', { src: p.homeImage ?? '', alt: '' });
    add('hero', p.hero?.image);
    add('overview', p.overview?.image);
    add('gallery', p.overview?.gallery);
    p.problem?.images?.forEach((image, i) => add(`problem-${i + 1}`, image));
    add('solution', p.solution?.image);
    add('process', p.process?.image);
    p.related?.forEach((r, i) => add(`related-${i + 1}`, { src: r.image }));
    return out;
  },
};
