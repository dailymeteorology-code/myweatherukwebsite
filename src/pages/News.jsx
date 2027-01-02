/* News: MyWeatherUK's weather stories.

   Reads the NewsArticle entity the admin News tab writes (Admin Settings -> News); an article shows here once Published is ticked. Two views on
   one page: every story (the newest large, the rest beside and below it, with a search and the categories), and one story to read, linkable as
   /News?a=<id>.

   Made anew on 2 Jan 2027 at the user's request ("make the News page much better and in my new style"): pictures right across, titles on them,
   liquid glass for what floats, and a calm page to read on. Its look: pages/news.css. What a story's picture is: components/news/stories.js. */
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, ChevronDown, ExternalLink, Newspaper, Search, Share2, X } from 'lucide-react';
import { mwuk } from '@/api/mwuk';
import { useTheme } from '@/components/ThemeContext';
import ArticleBody from '@/components/news/ArticleBody';
import Cover from '@/components/news/Cover';
import { CATS, dateOf, iconOf, minutesOf, skiesOf } from '@/components/news/stories';
import { introOf, parseArticle } from '@/lib/article';
import '@/components/app/liquid-glass.css';
import './news.css';

const address = (a) => `/News?a=${a.id}`;
const Kind = ({ a }) => { const Icon = iconOf(a); return <span className="ns-kind" data-kind={a.category}><Icon />{a.category || 'News'}</span>; };
const When = ({ a, long }) => <span className="ns-when">{a.published_at && <time dateTime={a.published_at}>{dateOf(a.published_at, long ? undefined : { day: 'numeric', month: 'short', year: 'numeric' })}</time>}<i />{minutesOf(a.body)} min read</span>;

/* a story as a picture with its title on it: the newest, and the two beside it */
function Poster({ a, sky, lead = false }) {
  const H = lead ? 'h2' : 'h3';
  return (
    <Link to={address(a)} className={`ns-poster${lead ? ' is-lead' : ''}`}>
      <Cover a={a} sky={sky} big={lead} />
      <span className="ns-on">
        <Kind a={a} />
        <H>{a.title}</H>
        {lead && <p>{introOf(a.body)}</p>}
        <When a={a} />
      </span>
    </Link>
  );
}
/* a story as a picture with its words below it (on a phone: beside it) */
const Card = ({ a, sky }) => (
  <Link to={address(a)} className="ns-card">
    <Cover a={a} sky={sky} />
    <span className="ns-words"><Kind a={a} /><h3>{a.title}</h3><p>{introOf(a.body)}</p><When a={a} /></span>
  </Link>
);

function Stories({ articles, skies }) {
  const [q, setQ] = useState(''), [cat, setCat] = useState('All'), needle = q.trim().toLowerCase();
  const kinds = Object.keys(CATS).filter((c) => articles.some((a) => a.category === c));
  const shown = articles.filter((a) => (cat === 'All' || a.category === cat) && (!needle || `${a.title} ${a.body}`.toLowerCase().includes(needle)));
  const front = !needle && cat === 'All' && shown.length > 0, beside = front && shown.length > 2 ? shown.slice(1, 3) : [], rest = front ? shown.slice(1 + beside.length) : shown;
  return (
    <div className="ns-wrap">
      <header className="ns-head">
        <div>
          <h1>News</h1>
          <p>Weather stories, storms and what is new on MyWeatherUK</p>
        </div>
        <label className="ns-search">
          <Search />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the stories" aria-label="Search the stories" enterKeyHint="search" />
          {q && <button type="button" onClick={() => setQ('')} aria-label="Clear the search"><X /></button>}
        </label>
      </header>
      {kinds.length > 1 && (
        <nav className="ns-kinds" aria-label="Category">
          {['All', ...kinds].map((c) => <button key={c} type="button" className={cat === c ? 'is-on' : ''} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}
        </nav>
      )}
      {front && (
        <section className={`ns-front${beside.length ? '' : ' is-one'}`} aria-label="Latest story">
          <Poster a={shown[0]} sky={skies[shown[0].id]} lead />
          {beside.length > 0 && <div className="ns-beside">{beside.map((a) => <Poster key={a.id} a={a} sky={skies[a.id]} />)}</div>}
        </section>
      )}
      {rest.length > 0 && (
        <section aria-label="Stories">
          {front && <h2 className="ns-title">More stories</h2>}
          <div className={`ns-cards${rest.length === 1 ? ' is-one' : ''}`}>{rest.map((a) => <Card key={a.id} a={a} sky={skies[a.id]} />)}</div>
        </section>
      )}
      {shown.length === 0 && (
        <section className="ns-none">
          <Search />
          <b>{articles.length ? 'No stories match' : 'No stories yet'}</b>
          <p>{articles.length ? 'Try another word, or look through every category.' : 'Stories appear here as soon as they are published.'}</p>
          {articles.length > 0 && <button type="button" className="ns-btn" onClick={() => { setQ(''); setCat('All'); }}>Show every story</button>}
        </section>
      )}
    </div>
  );
}

function Share({ a, glass }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const url = `${window.location.origin}${address(a)}`;
    /* the phone's own share sheet; on a computer, the link is copied */
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ title: a.title, url }); } catch { /* closed */ }
      return;
    }
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard blocked */ }
  };
  return <button type="button" className={glass ? 'lq lq-btn' : 'ns-btn'} onClick={share}>{copied ? <><Check /><span>Link copied</span></> : <><Share2 /><span>Share</span></>}</button>;
}

const YEAR_STORY = '6afe9d5e7b6d51e2948a7b44';
function Story({ a, articles, skies }) {
  /* the story of 2026 has a section of its own, which its text does not hold (components/news/PlaceYear.jsx) */
  const sections = useMemo(() => [...(a.id === YEAR_STORY ? [{ id: 'your-place', text: 'Your place in 2026' }] : []), ...parseArticle(a.body).filter((b) => b.kind === 'h')], [a.id, a.body]), many = sections.length >= 3;
  const others = articles.filter((o) => o !== a).slice(0, 3);
  const [here, setHere] = useState('');
  const jump = (e, id) => { e.preventDefault(); e.currentTarget.closest('details')?.removeAttribute('open'); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  /* the section being read: the last whose heading is above the upper third */
  useEffect(() => {
    if (!many) return undefined;
    let due = 0;
    const look = () => { due = 0; const y = window.innerHeight / 3; setHere(sections.filter((s) => (document.getElementById(s.id)?.getBoundingClientRect().top ?? 1e6) < y).at(-1)?.id || ''); };
    const on = () => { due ||= requestAnimationFrame(look); };
    look(); window.addEventListener('scroll', on, { passive: true });
    return () => { window.removeEventListener('scroll', on); cancelAnimationFrame(due); };
  }, [sections, many]);
  const list = sections.map((s) => <a key={s.id} href={`#${s.id}`} className={here === s.id ? 'is-here' : ''} onClick={(e) => jump(e, s.id)}>{s.text}</a>);
  return (
    <article className="ns-story">
      <header className="ns-hero">
        <Cover a={a} sky={skies[a.id]} big hero />
        <div className="ns-hero-top"><Link to="/News" className="lq lq-btn"><ArrowLeft /><span>All stories</span></Link><Share a={a} glass /></div>
        <div className="ns-hero-words"><Kind a={a} /><h1>{a.title}</h1><When a={a} long /></div>
      </header>
      <div className={`ns-read${many ? ' has-list' : ''}`}>
        {many && <aside className="ns-list" aria-label="In this story"><b>In this story</b>{list}</aside>}
        <div className="ns-text">
          {many && <details className="ns-fold"><summary>In this story<ChevronDown /></summary><div>{list}</div></details>}
          <ArticleBody text={a.body} id={a.id} />
          <footer className="ns-end">
            {a.link_url && <a className="ns-btn is-main" href={a.link_url} target="_blank" rel="noopener noreferrer">{a.link_label || 'Read more'}<ExternalLink /></a>}
            <Share a={a} />
          </footer>
        </div>
      </div>
      {others.length > 0 && (
        <section className="ns-wrap ns-others" aria-label="More stories">
          <h2 className="ns-title">More stories</h2>
          <div className={`ns-cards${others.length === 1 ? ' is-one' : ''}`}>{others.map((o) => <Card key={o.id} a={o} sky={skies[o.id]} />)}</div>
        </section>
      )}
    </article>
  );
}

export default function News() {
  const { isDark } = useTheme(), [params] = useSearchParams(), openId = params.get('a');
  const { data: articles, isLoading, isError } = useQuery({
    queryKey: ['news-articles'],
    queryFn: async () => {
      const all = await mwuk.entities.NewsArticle.list('-published_at');
      return (all || []).filter((a) => a.published && a.title)
        .sort((x, y) => (Date.parse(y.published_at) || 0) - (Date.parse(x.published_at) || 0));
    },
  });
  const open = openId && articles ? articles.find((a) => a.id === openId) : null, skies = useMemo(() => skiesOf(articles || []), [articles]);
  useEffect(() => { window.scrollTo(0, 0); }, [openId]);
  useEffect(() => { document.title = `${open ? open.title : 'News'} · MyWeatherUK`; }, [open]);

  return (
    <main className={`ns${isDark ? '' : ' is-light'}`}>
      {isLoading && <div className="ns-wrap"><div className="ns-skel" style={{ height: 64, width: '40%' }} /><div className="ns-skel" style={{ height: 460 }} /></div>}
      {isError && <div className="ns-wrap"><section className="ns-none"><Newspaper /><b>The stories could not be loaded. Please try again in a moment.</b></section></div>}
      {articles && openId && !open && (
        <div className="ns-wrap">
          <section className="ns-none">
            <Newspaper />
            <b>This story is not available</b>
            <p>It may have been taken down, or the link is not quite right.</p>
            <Link to="/News" className="ns-btn"><ArrowLeft />All stories</Link>
          </section>
        </div>
      )}
      {articles && open && <Story key={open.id} a={open} articles={articles} skies={skies} />}
      {articles && !openId && <Stories articles={articles} skies={skies} />}
    </main>
  );
}
