/* Choosing what the map shows (30 Dec 2026, the user: "fully redesign the variable search and selection as it is a bit weird and hard to find things
   and doesnt look the best"). One picker for phones, tablets and computers, in place of the two before it (LayerBrowser, LayerSheet).

   Its first page has the search, the layers somebody is likeliest to want (their favourites, the last few, the most used) and every category as a
   tile, all of it in view. A category is a page of its own: about six rows, each one thing (lib/layerFamilies.js), with its colours as the map draws
   them, one line saying what it is, and, where there is a choice (over how many hours, at what height), that choice as buttons on the row. Nothing is
   hidden behind an "i", and nothing is listed seven times over. On a computer the categories stay down the side.

   Typing goes through every layer, the best match first, by any of its words; the arrow keys and Enter take one. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Compass, Info, Search, Star, X } from 'lucide-react';
import { categoryOf, noteLayer, recentLayers } from '@/lib/modelLayers';
import { families, familyOf, findLayers } from '@/lib/layerFamilies';
import { useLanguage } from '@/lib/i18n';
import './variable-picker.css';

const dictionaries = import.meta.glob('../../lib/i18n/strings/*.json');
const Swatch = ({ ramp }) => <span className="vp-swatch" style={ramp ? { background: ramp } : undefined} aria-hidden="true">{!ramp && <Compass />}</span>;
const Icon = ({ name }) => <img src={`/icons/wx/${name}.svg`} alt="" draggable={false} />;

/* pulled down by its top it closes (phones) */
function usePull(ref, onClose) {
  const d = useRef(null);
  const end = (e) => {
    const p = d.current, el = ref.current;
    if (!p || p.id !== e.pointerId || !el) return;
    d.current = null; el.style.transition = '';
    if (p.dy > 120 || (p.dy > 30 && p.dy / Math.max(1, performance.now() - p.t) > 0.55)) { el.style.transform = `translateY(${el.offsetHeight + 20}px)`; setTimeout(onClose, 200); } else el.style.transform = '';
  };
  return {
    onPointerDown: (e) => {
      if (e.target.closest('button, input, select, a, label') || (e.pointerType === 'mouse' && e.button !== 0)) return;
      d.current = { id: e.pointerId, y: e.clientY, t: performance.now(), dy: 0 };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* follows without */ }
      if (ref.current) ref.current.style.transition = 'none';
    },
    onPointerMove: (e) => { const p = d.current; if (!p || p.id !== e.pointerId || !ref.current) return; p.dy = Math.max(0, e.clientY - p.y); ref.current.style.transform = `translateY(${p.dy}px)`; },
    onPointerUp: end, onPointerCancel: end,
  };
}

/**
 * items:   [{ key, label, group, desc, unit, ramp }] in the order they should be listed
 * popular: the keys of the most-used layers, most-used first
 * ready:   the keys of the layers already made on the server (a Set): those open at once
 * others:  layers this model does not have: the same, with `model` (its id) and `models` (the names of those that have it); onOther(key, model)
 * extra:   the model and the run, above the layers (phones and tablets)
 */
export default function VariablePicker({ items, popular = [], selected, onPick, onClose, title, subtitle, note, layout, style, query, setQuery, extra, modelAbout, favs = [], onFav, ready = null, light = false, others = [], onOther }) {
  const phone = layout === 'phone';
  const box = useRef(null), field = useRef(null), list = useRef(null), pull = usePull(box, onClose);
  const byKey = useMemo(() => new Map(items.map((it) => [it.key, it])), [items]);
  const cats = useMemo(() => {
    const m = new Map();
    for (const it of items) { if (!m.has(it.group)) m.set(it.group, { id: it.group, ...categoryOf(it.group), items: [] }); m.get(it.group).items.push(it); }
    return [...m.values()].map((c) => ({ ...c, rows: families(c.items) }));
  }, [items]);
  const few = items.length <= 14;                                                // a short list needs no categories: all of it at once
  const [cat, setCat] = useState(() => (phone ? null : byKey.get(selected)?.group || null));
  const open = few ? null : cats.find((c) => c.id === cat) || null;
  const [about, setAbout] = useState(false);
  const go = (id) => { setQuery(''); setCat(id); if (list.current) list.current.scrollTop = 0; };
  const pick = (key) => { noteLayer(key); onPick(key); };

  /* the names in the language of the page, to be searched too */
  const { lang } = useLanguage(), [words, setWords] = useState(null);
  useEffect(() => {
    let alive = true;
    setWords(null);
    if (lang !== 'en') dictionaries[`../../lib/i18n/strings/${lang}.json`]?.().then((m) => { if (alive) setWords(m.default.text || {}); }).catch(() => {});
    return () => { alive = false; };
  }, [lang]);
  const q = (query || '').trim();
  const how = useMemo(() => ({
    first: popular,
    more: (it) => { const f = familyOf(it.key); return words ? [words[it.label], f && words[f.name], f && words[f.part]].filter(Boolean) : []; },
    about: (it) => { const n = categoryOf(it.group).name; return words?.[n] ? [n, words[n]] : [n]; },
  }), [popular, words]);
  const found = useMemo(() => (!q ? null : findLayers(items, q, how)), [q, items, how]);
  const away = useMemo(() => (!q || !onOther ? [] : findLayers(others, q, how).slice(0, found?.length > 5 ? 3 : 6)), [q, others, how, found?.length, onOther]);
  const [at, setAt] = useState(0);
  useEffect(() => { setAt(0); if (list.current) list.current.scrollTop = 0; }, [q]);
  useEffect(() => { if (!phone) field.current?.focus({ preventScroll: true }); }, [phone]);
  useEffect(() => { list.current?.querySelector('.vp-hit.is-at')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const typing = (e) => {
    if (!found?.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, Math.min(found.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))); }
    if (e.key === 'Enter') { e.preventDefault(); pick(found[at]?.key || found[0].key); }
  };

  const star = (key, label) => onFav && (
    <button type="button" className={`vp-star${favs.includes(key) ? ' is-on' : ''}`} onClick={() => onFav(key)} aria-pressed={favs.includes(key)}
      aria-label={favs.includes(key) ? `Take ${label} out of your favourites` : `Add ${label} to your favourites`}><Star /></button>
  );
  const dot = (key) => (ready?.has(key) ? <i className="vp-ready" title="Ready: opens at once" /> : null);
  /* a layer as a tile: its colours and its name */
  const tile = (key) => {
    const it = byKey.get(key);
    return (
      <button key={key} type="button" className="vp-tile" aria-pressed={key === selected} onClick={() => pick(key)} title={it.desc || undefined}>
        <Swatch ramp={it.ramp} /><span><b>{it.label}</b>{it.unit ? <small>{it.unit}</small> : null}</span>
      </button>
    );
  };
  const tiles = (name, keys) => keys.length > 0 && <section className="vp-sec"><h3>{name}</h3><div className="vp-tiles">{keys.map(tile)}</div></section>;
  /* one thing, with its choice on it */
  const row = (r) => {
    const on = r.parts.find((p) => p.key === selected), use = on || r.parts[0], it = byKey.get(use.key), many = r.parts.length > 1;
    return (
      <div key={r.id} className={`vp-row${on ? ' is-on' : ''}`}>
        <button type="button" className="vp-main" aria-pressed={!!on} onClick={() => pick(use.key)}>
          <Swatch ramp={it.ramp} />
          <span className="vp-words"><b>{r.name}</b><small>{on && many ? it.desc || r.says : r.says}</small></span>
          {it.unit && <em>{it.unit}</em>}
        </button>
        {star(use.key, it.label)}
        {many && (
          <div className="vp-parts" role="group" aria-label={r.name}>
            {r.parts.map((p) => <button key={p.key} type="button" aria-pressed={p.key === selected} onClick={() => pick(p.key)} title={byKey.get(p.key).label}>{dot(p.key)}{p.name}</button>)}
          </div>
        )}
      </div>
    );
  };
  const hit = (it, i) => (
    <div key={it.key} className={`vp-row vp-hit${it.key === selected ? ' is-on' : ''}${i === at && !phone ? ' is-at' : ''}`}>
      <button type="button" className="vp-main" aria-pressed={it.key === selected} onClick={() => pick(it.key)} onMouseMove={() => at !== i && setAt(i)}>
        <Swatch ramp={it.ramp} />
        <span className="vp-words"><b>{it.label}</b><small>{it.desc}</small></span>
        <em>{categoryOf(it.group).name}</em>
      </button>
      {star(it.key, it.label)}
    </div>
  );

  const mine = favs.filter((k) => byKey.has(k)), last = recentLayers().filter((k) => byKey.has(k) && !mine.includes(k)).slice(0, 4);
  const most = popular.filter((k) => byKey.has(k) && !mine.includes(k) && !last.includes(k)).slice(0, phone ? 6 : 12);
  /* the live layers and the chances are few enough to stand there at once, each under its heading */
  const home = few ? <div className="vp-rows">{cats.flatMap((c) => c.rows).map(row)}</div> : !popular.length ? (
    <>
      {tiles('Your favourites', mine)}
      {cats.map((c) => (
        <section key={c.id} className="vp-sec"><h3><button type="button" onClick={() => go(c.id)}>{c.name}<ChevronRight /></button></h3><div className="vp-tiles">{c.items.map((it) => tile(it.key))}</div></section>
      ))}
    </>
  ) : (
    <>
      {tiles('Your favourites', mine)}
      {tiles('Recent', last)}
      {tiles('Most used', most)}
      {phone && (
        <section className="vp-sec"><h3>All layers</h3>
          <div className="vp-cats">
            {cats.map((c) => <button key={c.id} type="button" className="vp-cat" onClick={() => go(c.id)}><Icon name={c.icon} /><b>{c.name}</b>{c.items.some((x) => x.key === selected) ? <i className="vp-here" /> : null}<ChevronRight /></button>)}
          </div>
        </section>
      )}
    </>
  );
  const elsewhere = away.length > 0 && (
    <section className="vp-sec"><h3>In other models</h3>
      <div className="vp-rows is-found">
        {away.map((it) => (
          <div key={it.key} className="vp-row">
            <button type="button" className="vp-main" onClick={() => { noteLayer(it.key); onOther(it.key, it.model); }}>
              <Swatch ramp={it.ramp} /><span className="vp-words"><b>{it.label}</b><small>{it.models.join(', ')}</small></span><ChevronRight />
            </button>
          </div>
        ))}
      </div>
    </section>
  );
  const body = found
    ? (found.length || away.length ? <>{found.length > 0 && <div className="vp-rows is-found">{found.slice(0, 40).map(hit)}</div>}{elsewhere}</> : (
      <div className="vp-none"><p>{`Nothing called “${q}”.`}</p><div>{['Rain', 'Snow', 'Wind', 'Temperature', 'Cloud', 'Storm'].map((w) => <button key={w} type="button" onClick={() => setQuery(w)}>{w}</button>)}</div></div>
    ))
    : open ? <div key={open.id} className="vp-rows">{open.rows.map(row)}</div> : home;

  const page = phone && open && !found;
  return (
    <>
      {phone && <div className="vp-scrim" onClick={onClose} aria-hidden="true" />}
      <div ref={box} className={`vp is-${layout}${light ? ' is-light' : ''}`} role="dialog" aria-modal={phone} aria-label={title} style={style}>
        <header className="vp-head" {...(phone ? pull : {})}>
          {phone && <div className="vp-grab" aria-hidden="true"><i /></div>}
          <div className="vp-top">
            {page && <button type="button" className="vp-round" onClick={() => go(null)} aria-label="Back to all layers"><ChevronLeft /></button>}
            <div className="vp-title">
              <b>{page ? open.name : title}</b>
              {subtitle && !page && (
                <span>{subtitle}{modelAbout && <button type="button" onClick={() => setAbout((v) => !v)} aria-expanded={about} aria-label={`What ${modelAbout.name} is`}><Info /></button>}</span>
              )}
            </div>
            <button type="button" className="vp-round" onClick={onClose} aria-label="Close"><X /></button>
          </div>
          {about && modelAbout && !page && <p className="vp-about"><b>{modelAbout.name}</b> {modelAbout.text}</p>}
          {extra && !page && !found && <div className="vp-extra mdb-extra">{extra}</div>}
          <label className="vp-search">
            <Search aria-hidden="true" />
            <input ref={field} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={typing} placeholder="Search every layer: rain, gusts, fog…" aria-label="Search the layers" enterKeyHint="search" autoComplete="off" spellCheck={false} />
            {query ? <button type="button" onClick={() => { setQuery(''); field.current?.focus(); }} aria-label="Clear the search"><X /></button> : null}
          </label>
        </header>
        <div className="vp-body">
          {!phone && !few && (
            <nav className="vp-side" aria-label="Categories">
              <button type="button" aria-pressed={!found && !open} onClick={() => go(null)}><Icon name="mostlyClear" />Quick picks</button>
              {cats.map((c) => <button key={c.id} type="button" aria-pressed={!found && open?.id === c.id} onClick={() => go(c.id)}><Icon name={c.icon} />{c.name}</button>)}
            </nav>
          )}
          <div ref={list} className="vp-list">
            {body}
            {note && !found && !open ? <p className="vp-note">{note}</p> : null}
          </div>
        </div>
      </div>
    </>
  );
}
