'use client';

import { useState } from 'react';
import type { Locale } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { resolveDishPhoto } from '@/lib/photos';

interface DishPhotoProps {
  /** The dish's slug: a dish without a photo of its own gets its studio photo. */
  slug?: string;
  src?: string | null;
  alt: string;
  locale: Locale;
  variant?: 'card' | 'hero';
}

/**
 * Shows a dish or hero photo when there is one that is safe to request. An
 * illustrative studio photo carries a small caption naming what it shows. A
 * photo that fails to load gives way to the dish's studio photo.
 * Without a photo it keeps the exact visual footprint as a clearly marked
 * photo space labelled with the photo's alt text.
 */
export function DishPhoto({ slug, src, alt, locale, variant = 'card' }: DishPhotoProps) {
  const [failedUrls, setFailedUrls] = useState<readonly string[]>([]);
  const t = getDict(locale);
  const photo =
    [resolveDishPhoto(slug, src), resolveDishPhoto(slug, null)].find(
      (candidate) => candidate !== null && !failedUrls.includes(candidate.url),
    ) ?? null;

  if (photo) {
    const subject = photo.subject ? t.photos.subjects[photo.subject] : null;
    const image = (
      // eslint-disable-next-line @next/next/no-img-element -- photos are arbitrary menu URLs, not statically sized assets; failures fall back to a marked photo space
      <img
        src={photo.url}
        alt={subject ? t.photos.illustrativeAlt(subject) : alt}
        className={variant === 'hero' ? 'burger-img' : undefined}
        onError={() => setFailedUrls((prev) => [...prev, photo.url])}
      />
    );
    if (variant === 'hero') {
      return (
        <>
          {image}
          {subject ? <span className="vega-hero-illust">{t.photos.illustrative}</span> : null}
        </>
      );
    }
    return (
      <figure className="vega-photo-figure">
        <div className="vega-photo-frame">{image}</div>
        {subject ? (
          <figcaption className="vega-photo-caption">{t.photos.illustrativeCaption(subject)}</figcaption>
        ) : null}
      </figure>
    );
  }

  const label = alt.trim() || t.catalog.photoAlt;
  const space = (
    <div
      data-photo-space=""
      className={variant === 'hero' ? 'is-round' : undefined}
      role="img"
      aria-label={label}
    >
      <span className="photo-space-mark" aria-hidden="true">
        ✦
      </span>
      <span>{label}</span>
    </div>
  );
  return variant === 'hero' ? space : <div className="vega-photo-frame">{space}</div>;
}
