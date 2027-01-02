/* A News article on the page. How its text is written and read: lib/article.js. Everything is built as React elements, never as HTML, so an
   article cannot inject markup. */
import React, { useMemo, useState } from 'react';
import { parseArticle } from '@/lib/article';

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

/* a picture that takes itself away if its address is broken, rather than leaving a broken icon */
function Figure({ src, caption }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return caption ? <figure className="ns-fig"><figcaption>{caption}</figcaption></figure> : null;
  return (
    <figure className="ns-fig">
      <a href={src} target="_blank" rel="noopener noreferrer" aria-label="Open the picture full size">
        <img src={src} alt={caption || ''} loading="lazy" onError={() => setFailed(true)} />
      </a>
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export default function ArticleBody({ text }) {
  const blocks = useMemo(() => parseArticle(text), [text]);
  return (
    <div className="ns-prose">
      {blocks.map((b, i) => {
        if (b.kind === 'img') return <Figure key={i} src={b.src} caption={b.caption} />;
        if (b.kind === 'h') return <h2 key={i} id={b.id}>{b.text}</h2>;
        if (b.kind === 'ul') return <ul key={i}>{b.items.map((x, k) => <li key={k}><Inline text={x} /></li>)}</ul>;
        if (b.kind === 'ol') return <ol key={i}>{b.items.map((x, k) => <li key={k}><Inline text={x} /></li>)}</ol>;
        if (b.kind === 'quote') return <blockquote key={i}><Inline text={b.text} /></blockquote>;
        return <p key={i}><Inline text={b.text} /></p>;
      })}
    </div>
  );
}
