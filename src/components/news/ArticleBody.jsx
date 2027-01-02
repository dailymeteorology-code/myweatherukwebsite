/* A News article on the page. How its text is written and read: lib/article.js. Everything is built as React elements, never as HTML, so an
   article cannot inject markup. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { parseArticle } from '@/lib/article';
import { lazyPage } from '@/lib/lazyPage';

/* what belongs to one story alone, after its first paragraphs */
const YearPlace = lazyPage(() => import('./PlaceYear'), { fallback: <div style={{ minHeight: 220 }} /> });
const OWN = { '6afe9d5e7b6d51e2948a7b44': YearPlace };

/** Bold and links inside a run of text. */
function Inline({ text }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*|https?:\/\/[^\s<>()]+)/g);
  return parts.map((t, i) => {
    if (!t) return null;
    if (/^\*\*[^*]+\*\*$/.test(t)) return <strong key={i}>{t.slice(2, -2)}</strong>;
    if (/^https?:\/\//.test(t)) {
      const url = t.replace(/[.,;:!?'"]+$/, ''), rest = t.slice(url.length);
      return <React.Fragment key={i}><a href={url} target="_blank" rel="noopener noreferrer">{url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a>{rest}</React.Fragment>;
    }
    return <React.Fragment key={i}>{t}</React.Fragment>;
  });
}

const DRAWN = /^\/uploads\/year-2026-(temperature|graph|months|rain|december)\.jpg$/;
/* the pictures of the year's story follow the Met Office's figures: drawn again, just before they are reached, once those are out (yearStory.js) */
function useDrawn(src, box) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    setUrl(null);
    if (!src || !DRAWN.test(src) || !box.current) return undefined;
    let alive = true, mine = null;
    const see = new IntersectionObserver(async ([e]) => {
      if (!e.isIntersecting) return;
      see.disconnect();
      const blob = await import('./yearStory').then((m) => m.redraw(src)).catch(() => null);
      if (blob && alive) { mine = URL.createObjectURL(blob); setUrl(mine); }
    }, { rootMargin: '900px 0px' });
    see.observe(box.current);
    return () => { alive = false; see.disconnect(); if (mine) URL.revokeObjectURL(mine); };
  }, [src, box]);
  return url;
}

/* a picture that takes itself away if its address is broken, rather than leaving a broken icon */
function Figure({ src, caption }) {
  const [failed, setFailed] = useState(false), box = useRef(null), drawn = useDrawn(src, box), at = drawn || src;
  if (!src || failed) return caption ? <figure className="ns-fig"><figcaption>{caption}</figcaption></figure> : null;
  return (
    <figure className="ns-fig" ref={box}>
      <a href={at} target="_blank" rel="noopener noreferrer" aria-label="Open the picture full size">
        <img src={at} alt={caption || ''} loading="lazy" onError={() => setFailed(true)} />
      </a>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export default function ArticleBody({ text, id }) {
  const blocks = useMemo(() => parseArticle(text), [text]), Own = OWN[id], before = blocks.findIndex((b) => b.kind !== 'p');
  return (
    <div className="ns-prose">
      {blocks.map((b, i) => {
        const own = Own && i === before ? <Own key="own" /> : null;
        return own ? <React.Fragment key={i}>{own}{draw(b, i)}</React.Fragment> : draw(b, i);
      })}
    </div>
  );
}
function draw(b, i) {
  if (b.kind === 'img') return <Figure key={i} src={b.src} caption={b.caption} />;
  if (b.kind === 'h') return <h2 key={i} id={b.id}>{b.text}</h2>;
  if (b.kind === 'ul') return <ul key={i}>{b.items.map((x, k) => <li key={k}><Inline text={x} /></li>)}</ul>;
  if (b.kind === 'ol') return <ol key={i}>{b.items.map((x, k) => <li key={k}><Inline text={x} /></li>)}</ol>;
  if (b.kind === 'quote') return <blockquote key={i}><Inline text={b.text} /></blockquote>;
  return <p key={i}><Inline text={b.text} /></p>;
}
