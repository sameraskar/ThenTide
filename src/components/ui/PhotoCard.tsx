// Editorial photo card (concept: Timeline and Home cards with a photograph above a Newsreader title,
// a short caption and a date line). next/image fills a fixed aspect-ratio frame, so the layout never
// shifts and never overflows at 360 px (Req 18.15).
// Alt text is required by type (design "Timeline components", Req 17.11): a non-empty `alt`, or an
// explicit `decorative` flag that renders alt="". A literal `alt=""` without `decorative` does not compile.
import Image, { type StaticImageData } from 'next/image';
import type { ReactNode } from 'react';
import { Card, type CardElement } from './Card';
import { cx } from './cx';
import { Heading, type HeadingLevel, Text } from './Text';

type NonEmpty<S extends string> = S extends '' ? never : S;

export type PhotoAlt<A extends string> = { alt: NonEmpty<A>; decorative?: false } | { alt?: ''; decorative: true };

export type PhotoAspect = '4/3' | '3/2' | '16/9' | '1/1';

const ASPECT_CLASSES: Record<PhotoAspect, string> = {
  '4/3': 'aspect-4/3',
  '3/2': 'aspect-3/2',
  '16/9': 'aspect-video',
  '1/1': 'aspect-square',
};

export type PhotoCardProps<A extends string> = PhotoAlt<A> & {
  src: string | StaticImageData;
  /** Frame ratio; default 4:3 (design PhotoCard). */
  aspect?: PhotoAspect;
  /** next/image `sizes`; default fits the 720 px column. */
  sizes?: string;
  title?: ReactNode;
  titleAs?: HeadingLevel;
  /** Editorial caption below the title. */
  caption?: ReactNode;
  /** Date or metadata line, set in IBM Plex Mono (wrap dates in <time> for machine-readable values). */
  meta?: ReactNode;
  as?: CardElement;
  className?: string;
  children?: ReactNode;
};

export const DEFAULT_PHOTO_SIZES = '(min-width: 1024px) 720px, 100vw';

export function PhotoCard<A extends string>(props: PhotoCardProps<A>) {
  const {
    src,
    aspect = '4/3',
    sizes = DEFAULT_PHOTO_SIZES,
    title,
    titleAs = 'h3',
    caption,
    meta,
    as = 'article',
    className,
    children,
  } = props;
  const alt = props.decorative ? '' : props.alt;
  if (process.env.NODE_ENV !== 'production' && !props.decorative && alt.trim() === '') {
    console.error('PhotoCard: `alt` must describe the image; pass `decorative` for purely decorative images.');
  }
  const hasBody = title !== undefined || caption !== undefined || meta !== undefined || children !== undefined;
  return (
    <Card as={as} padding="none" className={cx('min-w-0 overflow-hidden', className)}>
      <div className={cx('relative w-full bg-surface-alt', ASPECT_CLASSES[aspect])}>
        <Image src={src} alt={alt} fill sizes={sizes} className="object-cover" />
      </div>
      {hasBody ? (
        <div className="flex flex-col gap-1 p-4 md:p-5">
          {title !== undefined ? (
            <Heading as={titleAs} variant="heading" className="wrap-anywhere">
              {title}
            </Heading>
          ) : null}
          {caption !== undefined ? <Text tone="muted">{caption}</Text> : null}
          {meta !== undefined ? (
            <Text as="div" variant="meta" tone="muted">
              {meta}
            </Text>
          ) : null}
          {children}
        </div>
      ) : null}
    </Card>
  );
}
