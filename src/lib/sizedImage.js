/* Web-sized copies of this site's own uploads (server/imageSizes.js). Anything that is not a
   local upload (a picture on another site, say) is returned untouched. The site's own logo (/logo.png, 1.6 MB
   at its full 2000 px) has small copies made from it, for where it is shown small. */
const LOCAL = /^\/uploads\/([\w.-]+\.(?:jpe?g|png|webp))$/i;

export function sized(url, w) {
  if (url === '/logo.png' && w <= 320) return w <= 96 ? '/icons/logo-96.webp' : '/icons/logo-320.webp';
  const m = LOCAL.exec(url || '');
  return m ? `/api/img/${m[1]}?w=${w}` : url;
}

/** srcSet for an <img>, or undefined for an image that cannot be resized */
export function sizedSet(url, widths = [480, 800, 1200, 1600]) {
  return LOCAL.test(url || '') ? widths.map((w) => `${sized(url, w)} ${w}w`).join(', ') : undefined;
}
