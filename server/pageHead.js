/* The pages as they are sent (29 Dec 2026). The site is one page that draws itself in the browser, so every address used to go out with the
   same head: "MyWeatherUK" was the title of all of them for a search engine, and a story shared on WhatsApp or X showed neither its headline nor
   its picture. Here dist/index.html goes out with the title, the description and the picture of the page that was asked for
   (src/lib/pageMeta.js; a news story gives its own), a page that does not exist answers 404, and so does a file that is not there (a script of an
   earlier version used to come back as this page, with a 200).

     GET /robots.txt     everything may be read but the account and admin routes
     GET /sitemap.xml    the open pages and the published stories */
import fs from 'node:fs';
import path from 'node:path';
import { SITE, openPages, pageAt, titleOf } from '../src/lib/pageMeta.js';
import { coverOf, introOf } from '../src/lib/article.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PICTURE = '/icons/app/app-maskable-512.png';                    // the logo on the site's own navy

/** At most n characters, whole words. */
export function shorten(text, n) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).replace(/\s+\S*$/, '').replace(/[\s,;:.–—-]+$/, '')}…`;
}

const stories = (db) => db.list('NewsArticle').filter((a) => a.published === true && a.title);
/* an upload goes out web-sized (server/imageSizes.js): the services that show a preview turn a picture of many megabytes down */
const pictureOf = (a) => { const src = coverOf(a); return src && src.replace(/^\/uploads\/([\w.-]+\.(?:jpe?g|png|webp))$/i, '/api/img/$1?w=1200'); };

/** What the head of the page at this address says: { status, title, description, path, picture, large, type, hidden }. */
export function headOf(address, { db }) {
  const url = new URL(address, 'http://site');
  const page = pageAt(url.pathname);
  if (!page) return { status: 404, title: titleOf('Page not found'), description: 'There is nothing at this address.', path: null, picture: PICTURE, type: 'website', hidden: true };
  const head = { status: 200, title: titleOf(page.title), description: page.description, path: page.path, picture: PICTURE, type: 'website', hidden: !!page.hidden };
  if (page.path === '/') {
    const own = String(db.list('SiteSettings')[0]?.description || '').trim();       // the admin's own line about the site
    if (own) head.description = own;
  }
  const id = page.path === '/News' && url.searchParams.get('a');
  if (id) {
    const a = stories(db).find((x) => x.id === id);
    if (!a) return { ...head, status: 404, hidden: true };
    const picture = pictureOf(a);
    return { ...head, title: titleOf(a.title), description: shorten(introOf(a.body), 200) || page.description, path: `/News?a=${encodeURIComponent(a.id)}`,
      picture: picture || PICTURE, large: !!picture, type: 'article' };
  }
  return head;
}

/** The built page with that head in it. site: the address of the site, without a last slash. */
export function withHead(html, h, site) {
  const at = (p) => (/^https?:/i.test(p) ? p : site + p);
  const tags = [
    `<title>${esc(h.title)}</title>`,
    `<meta name="description" content="${esc(h.description)}" />`,
    h.hidden ? '<meta name="robots" content="noindex" />' : '',
    h.path ? `<link rel="canonical" href="${esc(at(h.path))}" />` : '',
    `<meta property="og:site_name" content="${SITE}" />`,
    `<meta property="og:type" content="${h.type}" />`,
    `<meta property="og:title" content="${esc(h.title.replace(` · ${SITE}`, ''))}" />`,
    `<meta property="og:description" content="${esc(h.description)}" />`,
    h.path ? `<meta property="og:url" content="${esc(at(h.path))}" />` : '',
    `<meta property="og:image" content="${esc(at(h.picture))}" />`,
    `<meta name="twitter:card" content="${h.large ? 'summary_large_image' : 'summary'}" />`,
  ].filter(Boolean).join('\n    ');
  return html
    .replace(/[ \t]*<meta name="description"[^>]*>\s*\n?/i, '')
    /* the browser's tab does not need the logo at its full 1.6 MB */
    .replace(/(<link rel="icon"[^>]*href=")\/logo\.png"/i, '$1/icons/app/app-192.png"')
    .replace(/(<link rel="apple-touch-icon"[^>]*href=")\/logo\.png"/i, `$1${PICTURE}"`)
    .replace(/<title>[\s\S]*?<\/title>/i, () => tags);
}

/** The built pages. `site` is the site's address (SITE_URL); without one, whatever address was asked. */
export function mountPages(app, { dist, db, site = '' }) {
  const file = path.join(dist, 'index.html');
  const siteOf = (req) => site || `${req.protocol}://${req.get('host')}`;
  let kept = null;                                                      // the page as built, until a new build is laid over it
  const built = () => {
    try {
      const { mtimeMs } = fs.statSync(file);
      if (kept?.mtimeMs !== mtimeMs) kept = { mtimeMs, html: fs.readFileSync(file, 'utf8') };
    } catch (e) { if (!kept) throw e; }                                  // the moment an update swaps the folders
    return kept.html;
  };

  app.get('/robots.txt', (req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600')
    .send(`User-agent: *\nDisallow: /api/auth/\nDisallow: /api/admin/\n\nSitemap: ${siteOf(req)}/sitemap.xml\n`));

  app.get('/sitemap.xml', (req, res) => {
    const base = siteOf(req);
    const rows = [
      ...openPages().map((p) => `  <url><loc>${esc(base + p.path)}</loc></url>`),
      ...stories(db).map((a) => {
        const t = new Date(a.updated_date || a.published_at || NaN);
        return `  <url><loc>${esc(`${base}/News?a=${encodeURIComponent(a.id)}`)}</loc>${Number.isNaN(t.getTime()) ? '' : `<lastmod>${t.toISOString().slice(0, 10)}</lastmod>`}</url>`;
      }),
    ];
    res.type('application/xml').set('Cache-Control', 'public, max-age=3600')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`);
  });

  /* the page itself, wherever nothing before it had an answer (express.static goes first; no page's address has a dot in it) */
  app.get(/^(?!\/(api|uploads)\/).*/, (req, res) => {
    if (/\.\w{1,12}$/.test(req.path)) return res.status(404).type('text/plain').send('Not found');
    const h = headOf(req.originalUrl, { db });
    return res.status(h.status).type('html').set('Cache-Control', 'public, max-age=0').send(withHead(built(), h, siteOf(req)));
  });
}
