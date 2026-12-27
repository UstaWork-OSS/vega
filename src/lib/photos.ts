// What each bundled studio photo shows. The photos are illustrative: they set
// the mood of a dish, so the page always names what is really pictured.
export type PhotoSubject =
  | 'burger'
  | 'eggplantDip'
  | 'halloumi'
  | 'lambShank'
  | 'figTart'
  | 'lemonade'
  | 'espressoTonic';

export interface ResolvedPhoto {
  url: string;
  /** What an illustrative photo shows, or null for the restaurant's own photo. */
  subject: PhotoSubject | null;
}

// Every photo shipped in /public/images/design. Any other root-relative path is
// never requested, so missing artwork produces no 404 and no console error: the
// dish shows its studio photo, or a clearly marked photo space without one.
const STUDIO_PHOTOS: Readonly<Record<PhotoSubject, string>> = {
  burger: '/images/design/72ef9499-illustrative-hero-smash-burger.jpg',
  eggplantDip: '/images/design/99082eb3-illustrative-charred-eggplant-dip.jpg',
  halloumi: '/images/design/3920c948-illustrative-crispy-chili-halloumi.jpg',
  lambShank: '/images/design/1e8ea004-illustrative-braised-lamb-shank.jpg',
  figTart: '/images/design/11c3894b-illustrative-burnt-honey-fig-tart.jpg',
  lemonade: '/images/design/42362819-illustrative-sumac-mint-lemonade.jpg',
  espressoTonic: '/images/design/0f2637fd-illustrative-espresso-tonic.jpg',
};

const SUBJECT_BY_URL: ReadonlyMap<string, PhotoSubject> = new Map(
  (Object.keys(STUDIO_PHOTOS) as PhotoSubject[]).map((subject) => [STUDIO_PHOTOS[subject], subject]),
);

// The closest studio photo for each signature dish, by the dish's slug. It is
// used while the dish has no photo of its own.
const DISH_SUBJECTS: ReadonlyMap<string, PhotoSubject> = new Map<string, PhotoSubject>([
  ['charred-burrata-tomato', 'eggplantDip'],
  ['crispy-cauliflower-harissa', 'halloumi'],
  ['aegean-mezze-trio', 'eggplantDip'],
  ['vega-double-smash', 'burger'],
  ['hot-honey-chicken-grill', 'lambShank'],
  ['wood-fired-ribeye-skewer', 'lambShank'],
  ['truffle-parmesan-fries', 'halloumi'],
  ['blistered-broccolini-lemon', 'halloumi'],
  ['smoked-corn-elote', 'halloumi'],
  ['burnt-basque-cheesecake', 'figTart'],
  ['blood-orange-spritz', 'lemonade'],
  ['iced-pistachio-latte', 'espressoTonic'],
]);

export const HERO_PHOTO_URL = STUDIO_PHOTOS.burger;

const DISH_PHOTO_PATH = /^\/images\/dishes\/([a-z0-9-]+)\.jpg$/;
const MAX_URL_LENGTH = 2048;
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/;

function studioPhoto(subject: PhotoSubject | undefined): ResolvedPhoto | null {
  return subject ? { url: STUDIO_PHOTOS[subject], subject } : null;
}

/**
 * Returns the photo to show for a dish, or null when there is none that is safe
 * to request. The dish's own photo comes first; a dish without a usable one
 * falls back to its studio photo.
 */
export function resolveDishPhoto(
  slug: string | null | undefined,
  photoUrl: string | null | undefined,
): ResolvedPhoto | null {
  const trimmed = photoUrl?.trim() ?? '';
  const fallback = studioPhoto(slug ? DISH_SUBJECTS.get(slug) : undefined);
  if (!trimmed) return fallback;
  if (trimmed.length > MAX_URL_LENGTH || CONTROL_OR_BACKSLASH.test(trimmed)) return fallback;
  if (/^https?:\/\//i.test(trimmed)) return { url: trimmed, subject: null };
  const dishPath = DISH_PHOTO_PATH.exec(trimmed);
  return studioPhoto(dishPath ? DISH_SUBJECTS.get(dishPath[1]) : SUBJECT_BY_URL.get(trimmed)) ?? fallback;
}
