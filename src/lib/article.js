/* A News article's text, as the admin's editor writes it: plain text in blocks separated by a blank line.

     **Heading**              a block that is one bold line is a section heading
     - item / 1. item         a block of lines starting "- " or "1. " is a list
     > quote                  a block starting "> " is a pull quote
     [[img:URL|caption]]      a figure; text after the closing ]] is the caption too (the editor's upload button inserts a bare
                              [[img:URL]] and the caption follows it)

   Read by the page (components/news/ArticleBody.jsx, pages/News.jsx) and by the server for the link's preview (server/pageHead.js): plain
   JavaScript, no React in here. */

export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/** The article's blocks: what each is and its text. Headings get unique ids. */
export function parseArticle(text) {
  const ids = new Set();
  const uniq = (s) => { let id = slug(s) || 'section', n = 2; while (ids.has(id)) id = `${slug(s)}-${n++}`; ids.add(id); return id; };
  return (text || '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((b) => {
    const img = b.match(/^\[\[img:([^|\]]+?)(?:\|([\s\S]*?))?\]\]([\s\S]*)$/);
    if (img) {
      const src = img[1].trim();
      return { kind: 'img', src: /^(https?:\/\/|\/)/i.test(src) ? src : null, caption: (img[2] || img[3] || '').trim() || null };
    }
    const h = b.match(/^\*\*([^\n]+)\*\*$/);
    if (h) return { kind: 'h', text: h[1].trim(), id: uniq(h[1]) };
    if (/^-\s/.test(b)) return { kind: 'ul', items: b.split('\n').map((l) => l.replace(/^-\s*/, '').trim()).filter(Boolean) };
    if (/^\d+[.)]\s/.test(b)) return { kind: 'ol', items: b.split('\n').map((l) => l.replace(/^\d+[.)]\s*/, '').trim()).filter(Boolean) };
    if (/^>\s?/.test(b)) return { kind: 'quote', text: b.split('\n').map((l) => l.replace(/^>\s?/, '')).join(' ') };
    return { kind: 'p', text: b };
  });
}

/** The story's picture: its own, else the first in its text, else none. */
export const coverOf = (a) => a.image_url || parseArticle(a.body).find((b) => b.kind === 'img' && b.src)?.src || null;

/** Its first paragraph, as plain words. */
export const introOf = (body) => (parseArticle(body).find((b) => b.kind === 'p')?.text || '').replace(/\*\*/g, '');
