/** Responsive WebP sources for local service JPEGs. Original JPEG stays the fallback. */
export function localPhotoSources(jpgPath: string) {
  const base = jpgPath.replace(/\.jpe?g$/i, '');
  return {
    jpg: jpgPath,
    webp: `${base}-800.webp`,
    webpSrcSet: `${base}-400.webp 400w, ${base}-800.webp 800w, ${base}-1600.webp 1600w`,
  };
}

export const SERVICE_CARD_SIZES = '(min-width: 1024px) 280px, (min-width: 640px) 50vw, 100vw';
export const SERVICE_PANEL_SIZES = '(min-width: 1024px) 540px, 100vw';
export const SERVICE_HERO_SIZES = '100vw';
