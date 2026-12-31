/* The sheet a forecast graphic is added and edited in (moved out of ForecastSection.jsx on 31 Dec 2026, so the home page and the Active
   Graphics page share it). Opened through useGraphicPublisher.jsx, which does the saving. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import {
  AlertTriangle, AlignLeft, Bold, CalendarClock, Check, CheckCircle2, ChevronDown, Clock3, Copy, Eraser, Flag, Gauge, ImagePlus, Info, Italic,
  Loader2, MapPin, Palette, Plus, RefreshCw, Type, Upload, X, Zap,
} from 'lucide-react';
import { isValid } from 'date-fns';
import ThunderstormPanel from '@/components/ThunderstormPanel';
import { GRAPHIC_LEVEL_NAMES, GraphicLevelChoice, GraphicLevelPill, normLevel } from '@/components/graphics/GraphicMeta';
import { CONDITION_CONFIG, DEFAULT_CFG, RichText } from '@/components/graphics/graphicParts';
import { CONDITION_RANGES, CONDITION_SUBTYPES, NEW_FORM_JSON, asPlace, detailsFrom, formOf, newForm, placeName } from '@/components/graphics/graphicForm';
import { useTheme } from '@/components/ThemeContext';
import { plainText, TEXT_COLOURS, richTextCss } from '@/lib/cleanHtml';
import { keywordsIn } from '@/lib/keywordColours';

/* The risk ladder and its colours are the studio's, not a private copy: GRAPHIC_RISK_LEVELS in GraphicMeta. */
const IMPACT_LEVELS = GRAPHIC_LEVEL_NAMES;
const CONDITIONS = Object.keys(CONDITION_CONFIG);

/* ─────────────────────────────────────────────
   RICH TEXT EDITOR (the description, in the add / edit sheet)
   Bold, italic, a colour and "clear formatting"; Enter is a line break and a paste comes in as
   plain text (anything pasted from Word or a web page used to carry its fonts and backgrounds
   into the published description). Styles: .gm-rte-* in GM_CSS.
───────────────────────────────────────────── */
function RichTextEditor({ value, onChange, placeholder }) {
  const editorRef = useRef(null);
  const barRef = useRef(null);
  const [showColours, setShowColours] = useState(false);
  const [words, setWords] = useState(() => plainText(value).split(/\s+/).filter(Boolean).length);

  // the editor owns its content after the first render (it is re-keyed to start again)
  useEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = value || '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!showColours) return undefined;
    const away = (e) => { if (!barRef.current?.contains(e.target)) setShowColours(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [showColours]);

  // Browsers wrap new lines in <div>/<p>; keep the description as text and <br>s.
  const normalizeHtml = (html) => html
    .replace(/<div><br\s*\/?><\/div>/gi, '<br>')
    .replace(/<div>(.*?)<\/div>/gi, (_, inner) => inner + '<br>')
    .replace(/<p><br\s*\/?><\/p>/gi, '<br>')
    .replace(/<p>(.*?)<\/p>/gi, (_, inner) => inner + '<br>')
    .replace(/(<br\s*\/?>)+$/i, '');

  const emit = () => {
    const el = editorRef.current;
    if (!el) return;
    onChange(normalizeHtml(el.innerHTML));
    setWords(el.innerText.split(/\s+/).filter(Boolean).length);
  };
  const exec = (cmd, val = null) => {
    editorRef.current?.focus();
    document.execCommand(cmd, false, val);
    emit();
  };
  const handlePaste = (e) => {
    if ([...(e.clipboardData?.files || [])].some((f) => f.type.startsWith('image/'))) return;   // an image: the sheet takes it as the graphic
    e.preventDefault();
    document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain'));
    emit();
  };
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) { e.preventDefault(); document.execCommand('insertLineBreak'); }
  };
  const tool = (title, Icon, run) => (
    <button type="button" title={title} aria-label={title} onMouseDown={(e) => { e.preventDefault(); run(); }}><Icon /></button>
  );

  return (
    <div className="gm-rte">
      <div className="gm-rte-bar" ref={barRef}>
        {tool('Bold', Bold, () => exec('bold'))}
        {tool('Italic', Italic, () => exec('italic'))}
        {tool('Text colour', Palette, () => setShowColours((v) => !v))}
        <span className="gm-rte-sep" />
        {tool('Clear formatting', Eraser, () => exec('removeFormat'))}
        <span className="gm-rte-count">{words} word{words === 1 ? '' : 's'}</span>
        {showColours && (
          <div className="gm-swatches" role="menu" aria-label="Text colour">
            {TEXT_COLOURS.map((c) => (
              <button key={c.value} type="button" title={c.label} aria-label={c.label} style={{ background: c.value }}
                onMouseDown={(e) => { e.preventDefault(); exec('foreColor', c.value); setShowColours(false); }} />
            ))}
          </div>
        )}
      </div>
      <div
        ref={editorRef}
        className="gm-rte-area"
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Description"
        onInput={emit}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        data-placeholder={placeholder}
      />
    </div>
  );
}
/* The key words as they will be coloured, under the description in the add / update sheet, and
   the switch that turns the colouring off for this graphic. */
function KeywordPanel({ html, on, onToggle }) {
  const text = plainText(html);
  const found = on && text ? keywordsIn(text) : [];
  return (
    <div className="gm-kw">
      <div className="gm-kw-head">
        <Switch on={on} onToggle={onToggle} colour="#a855f7" label="Colour key words automatically" />
        <div>
          <b>Colour key words automatically</b>
          <span>Warnings, risk levels, named storms, amounts and the weather each take their own colour. A word you colour yourself keeps your colour (White leaves it plain).</span>
        </div>
      </div>
      {on && text && (found.length ? (
        <>
          <div className="gm-kw-chips" aria-label="Key words found">
            {found.map((k) => <span key={k.text.toLowerCase()} style={{ '--c': k.colour }} title={k.kind}><i />{k.text}</span>)}
          </div>
          <div className="gm-kw-preview gm-desc-preview"><RichText html={html} auto /></div>
        </>
      ) : (
        <p className="gm-hint">No key words yet. Warnings (yellow warning), risk levels (SLGT, moderate risk), named storms, the weather (thunderstorms, heavy rain, snow, gales…) and amounts (60 mph, 20 mm, 5 cm, -3°C) are coloured as you write them.</p>
      ))}
    </div>
  );
}

/* The add / edit sheet's styles. Its own glass tokens, the home page's values, in a dark set and
   a light one (.is-light): it renders over whichever page opened it, so it cannot lean on that
   page's. Light and dark are different materials, as on the home page: in the dark the glass is
   white at low alpha over a deep sheet, in the light a near-opaque white with real hairlines. */
const GM_CSS = `
.gm { --gm-sheet: rgba(13,19,31,.82); --gm-card: rgba(255,255,255,.045); --gm-card-2: rgba(255,255,255,.1); --gm-field: rgba(0,0,0,.24);
  --glass-fill: rgba(255,255,255,.05); --glass-fill-strong: rgba(255,255,255,.09); --glass-hairline: rgba(255,255,255,.11); --glass-highlight: rgba(255,255,255,.14);
  --ink-1: #f2f6fc; --ink-2: #9fb0c6; --ink-3: rgba(159,176,198,.66); --gm-accent: #56b6f5; --gm-accent-ink: #04121f; --gm-danger: #f87171; --gm-warn: #fbbf24;
  --gm-scrim: rgba(2,6,14,.56); --gm-shadow: 0 1px 2px rgba(0,0,0,.35), 0 40px 90px -20px rgba(0,0,0,.75);
  position: fixed; inset: 0; z-index: 80; display: flex; align-items: center; justify-content: center; padding: 24px;
  background: var(--gm-scrim); -webkit-backdrop-filter: blur(10px) saturate(120%); backdrop-filter: blur(10px) saturate(120%);
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', Inter, Roboto, sans-serif;
  color: var(--ink-1); -webkit-font-smoothing: antialiased; text-align: left; }
.gm.is-light { --gm-sheet: rgba(244,247,252,.88); --gm-card: rgba(255,255,255,.74); --gm-card-2: #ffffff; --gm-field: rgba(255,255,255,.95);
  --glass-fill: rgba(255,255,255,.72); --glass-fill-strong: #ffffff; --glass-hairline: rgba(15,23,42,.1); --glass-highlight: rgba(255,255,255,.95);
  --ink-1: #0b1220; --ink-2: #4a5b70; --ink-3: rgba(74,91,112,.72); --gm-accent: #1d74c4; --gm-accent-ink: #ffffff; --gm-danger: #dc2626; --gm-warn: #b45309;
  --gm-scrim: rgba(15,23,42,.3); --gm-shadow: 0 1px 2px rgba(15,23,42,.06), 0 40px 90px -24px rgba(15,23,42,.38); }
.gm *, .gm *::before, .gm *::after { box-sizing: border-box; }
.gm-sheet { position: relative; display: flex; flex-direction: column; width: min(1120px, 100%); height: min(900px, calc(100vh - 48px)); height: min(900px, calc(100dvh - 48px));
  border-radius: 28px; overflow: hidden; background: var(--gm-sheet); border: 1px solid var(--glass-hairline); box-shadow: var(--gm-shadow), inset 0 1px 0 var(--glass-highlight);
  -webkit-backdrop-filter: blur(34px) saturate(185%); backdrop-filter: blur(34px) saturate(185%); }
.gm-sheet::before { content: ''; position: absolute; inset: 0; pointer-events: none; border-radius: inherit;
  background: radial-gradient(110% 55% at 0% -10%, rgba(86,182,245,.16), transparent 55%), radial-gradient(80% 45% at 100% 0%, rgba(167,139,250,.12), transparent 60%); }
.gm-head { position: relative; display: flex; align-items: center; gap: 12px; padding: 16px 16px 14px 20px; border-bottom: 1px solid var(--glass-hairline); }
.gm-badge { display: grid; place-items: center; width: 42px; height: 42px; flex-shrink: 0; border-radius: 14px; color: var(--gm-accent); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); box-shadow: inset 0 1px 0 var(--glass-highlight); }
.gm-head h3 { margin: 0; font-size: 1.14rem; font-weight: 700; letter-spacing: -.02em; color: var(--ink-1); }
.gm-head p { margin: 2px 0 0; font-size: .8rem; line-height: 1.35; color: var(--ink-3); }
.gm-x { margin-left: auto; display: grid; place-items: center; width: 38px; height: 38px; flex-shrink: 0; border-radius: 13px; cursor: pointer; color: var(--ink-2); background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.gm-x:hover { color: var(--ink-1); background: var(--glass-fill-strong); }
.gm-body { position: relative; flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
  display: grid; grid-template-columns: minmax(270px, 370px) minmax(0, 1fr); gap: 18px; padding: 18px 20px 26px; align-items: start; }
.gm-side { position: sticky; top: 0; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.gm-main { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.gm-card { border-radius: 20px; padding: 14px 16px 16px; background: var(--gm-card); border: 1px solid var(--glass-hairline); box-shadow: inset 0 1px 0 var(--glass-highlight); }
.gm-card h4 { display: flex; align-items: center; gap: 8px; margin: 0 0 12px; font-size: .72rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: var(--ink-3); }
.gm-card h4 svg { width: 15px; height: 15px; color: var(--ink-2); }
.gm-card h4 em { margin-left: auto; font-style: normal; font-weight: 600; letter-spacing: 0; text-transform: none; font-size: .8rem; color: var(--ink-2); }
.gm-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.gm-field > span:first-child { font-size: .8rem; font-weight: 600; color: var(--ink-2); }
.gm-field > span:first-child small { margin-left: 4px; font-size: .74rem; font-weight: 500; color: var(--ink-3); }
.gm-input, .gm-select { width: 100%; min-height: 42px; padding: 0 13px; border-radius: 13px; font: inherit; font-size: 15px; color: var(--ink-1); background: var(--gm-field); border: 1px solid var(--glass-hairline); outline: none; transition: border-color .15s, box-shadow .15s; }
.gm-input::placeholder { color: var(--ink-3); }
.gm-input:focus, .gm-select:focus { border-color: var(--gm-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--gm-accent) 24%, transparent); }
.gm-input.is-big { min-height: 50px; font-size: 1.06rem; font-weight: 600; }
.gm-input[type='datetime-local'] { font-size: 14px; color-scheme: dark; }
.gm.is-light .gm-input[type='datetime-local'] { color-scheme: light; }
.gm-select { appearance: none; -webkit-appearance: none; padding-right: 34px; cursor: pointer; font-size: 14px;
  background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
  background-position: calc(100% - 17px) 52%, calc(100% - 12px) 52%; background-size: 5px 5px; background-repeat: no-repeat; }
.gm-select option { color: #0b1220; background: #fff; }
.gm-step { margin-left: 9px; padding: 3px 9px; border-radius: 99px; font-size: .74rem; font-weight: 650; letter-spacing: 0; vertical-align: 2px; color: var(--gm-accent-ink); background: var(--gm-accent); }
.gm-copy { display: flex; flex-wrap: wrap; gap: 8px; }
.gm-copy .gm-select { flex: 1 1 240px; width: auto; min-width: 0; }
.gm-kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.gm-kinds button { padding: 10px 13px; border-radius: 14px; text-align: left; cursor: pointer; font: inherit; color: var(--ink-1); background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.gm-kinds button[aria-checked='true'] { border-color: var(--gm-accent); box-shadow: 0 0 0 1px var(--gm-accent); background: color-mix(in srgb, var(--gm-accent) 14%, transparent); }
.gm-kinds b { display: block; font-size: .92rem; font-weight: 650; }
.gm-kinds span { display: block; margin-top: 1px; font-size: .78rem; line-height: 1.35; color: var(--ink-3); }
.gm-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.gm-chips { display: flex; flex-wrap: wrap; gap: 7px; }
.gm-chip { display: inline-flex; align-items: center; gap: 7px; min-height: 36px; padding: 0 13px 0 11px; border-radius: 99px; cursor: pointer; font: inherit; font-size: .85rem; font-weight: 600; color: var(--ink-2); background: var(--glass-fill); border: 1px solid var(--glass-hairline); transition: background .15s, color .15s, border-color .15s, box-shadow .15s; }
.gm-chip:hover { color: var(--ink-1); background: var(--glass-fill-strong); }
.gm-chip svg { width: 15px; height: 15px; flex-shrink: 0; }
.gm-chip[aria-pressed='true'] { color: var(--ink-1); background: color-mix(in srgb, var(--c, var(--gm-accent)) 20%, transparent); border-color: var(--c, var(--gm-accent)); box-shadow: 0 0 0 1px var(--c, var(--gm-accent)); }
.gm-chip.is-sm { min-height: 30px; padding: 0 11px; font-size: .79rem; font-weight: 550; }
.gm-sub { display: flex; flex-direction: column; gap: 10px; margin-top: 12px; padding: 12px; border-radius: 16px; background: color-mix(in srgb, var(--c) 9%, transparent); border: 1px solid color-mix(in srgb, var(--c) 32%, transparent); }
.gm-sub > b { display: flex; align-items: center; gap: 7px; font-size: .8rem; font-weight: 700; color: var(--ink-1); }
.gm-sub > b svg { width: 15px; height: 15px; color: var(--c); }
.gm-quick { display: flex; flex-wrap: wrap; gap: 6px; }
.gm-quick button { min-height: 28px; padding: 0 10px; border-radius: 99px; cursor: pointer; font: inherit; font-size: .76rem; font-weight: 600; color: var(--ink-2); background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.gm-quick button:hover { color: var(--ink-1); background: var(--glass-fill-strong); }
.gm-span { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; font-size: .84rem; line-height: 1.4; color: var(--ink-2); }
.gm-span svg { width: 15px; height: 15px; flex-shrink: 0; }
.gm-span.is-bad { color: var(--gm-danger); }
.gm-span.is-warn { color: var(--gm-warn); }
.gm-ladder { display: flex; flex-wrap: wrap; gap: 7px; }
.gm-hint { margin: 10px 0 0; font-size: .78rem; line-height: 1.45; color: var(--ink-3); }
.gm-drop { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; width: 100%; aspect-ratio: 9 / 13; padding: 22px; border-radius: 22px; text-align: center; cursor: pointer; font: inherit; color: var(--ink-1);
  background: var(--gm-card); border: 1.5px dashed color-mix(in srgb, var(--ink-3) 75%, transparent); transition: border-color .15s, background .15s, transform .15s; }
.gm-drop:hover, .gm-drop.is-over { border-color: var(--gm-accent); background: color-mix(in srgb, var(--gm-accent) 9%, var(--gm-card)); }
.gm-drop.is-over { transform: scale(1.01); }
.gm-drop-icon { display: grid; place-items: center; width: 58px; height: 58px; border-radius: 19px; color: var(--gm-accent); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); box-shadow: inset 0 1px 0 var(--glass-highlight); }
.gm-drop b { font-size: 1rem; font-weight: 650; }
.gm-drop span { font-size: .8rem; line-height: 1.5; color: var(--ink-3); }
.gm-drop kbd { font: inherit; font-size: .74rem; font-weight: 600; padding: 1px 6px; border-radius: 6px; color: var(--ink-2); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); }
.gm-shot { position: relative; overflow: hidden; border-radius: 22px; background: rgba(0,0,0,.2); border: 1px solid var(--glass-hairline); transition: box-shadow .15s; }
.gm-shot.is-over { box-shadow: 0 0 0 3px var(--gm-accent); }
.gm-shot img { display: block; width: 100%; max-height: min(62vh, 640px); object-fit: contain; }
.gm-shot-bar { position: absolute; left: 10px; right: 10px; bottom: 10px; display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-wrap: wrap; }
.gm-shot-bar span.gm-pill { margin-right: auto; }
.gm-pill { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 0 11px; border-radius: 99px; font: inherit; font-size: .75rem; font-weight: 600; color: #fff; background: rgba(10,16,28,.56); border: 1px solid rgba(255,255,255,.22); -webkit-backdrop-filter: blur(14px) saturate(160%); backdrop-filter: blur(14px) saturate(160%); }
button.gm-pill { cursor: pointer; }
button.gm-pill:hover { background: rgba(10,16,28,.78); }
.gm-busy { position: absolute; inset: 0; display: grid; place-items: center; align-content: center; gap: 8px; font-size: .86rem; font-weight: 600; color: #fff; background: rgba(6,10,18,.45); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
.gm-note { display: flex; align-items: flex-start; gap: 9px; margin: 0; padding: 10px 12px; border-radius: 14px; font-size: .82rem; line-height: 1.45; color: var(--ink-2); background: var(--gm-card); border: 1px solid var(--glass-hairline); }
.gm-note svg { width: 16px; height: 16px; flex-shrink: 0; margin-top: 1px; }
.gm-note.is-warn { color: var(--gm-warn); background: color-mix(in srgb, var(--gm-warn) 10%, transparent); border-color: color-mix(in srgb, var(--gm-warn) 32%, transparent); }
.gm-note.is-info { color: var(--ink-1); background: color-mix(in srgb, var(--gm-accent) 12%, transparent); border-color: color-mix(in srgb, var(--gm-accent) 32%, transparent); }
.gm-note.is-info svg { color: var(--gm-accent); }
.gm-note button { margin-left: auto; padding: 0; border: 0; background: none; font: inherit; font-weight: 700; color: var(--gm-accent); cursor: pointer; white-space: nowrap; }
.gm-preview { display: flex; flex-direction: column; gap: 8px; }
.gm-preview > p { margin: 0; font-size: .68rem; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: var(--ink-3); }
.gm-preview h5 { margin: 0; font-size: 1.02rem; font-weight: 700; letter-spacing: -.015em; line-height: 1.25; color: var(--ink-1); overflow-wrap: break-word; }
.gm-tags { display: flex; flex-wrap: wrap; gap: 5px; }
.gm-tag { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 99px; font-size: .74rem; font-weight: 600; color: var(--ink-1); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); }
.gm-tag i { width: 7px; height: 7px; border-radius: 99px; }
.gm-preview small { font-size: .79rem; color: var(--ink-3); }
.gm-add { display: flex; gap: 8px; }
.gm-add .gm-input { flex: 1; }
.gm-iconbtn { display: grid; place-items: center; width: 42px; height: 42px; flex-shrink: 0; border-radius: 13px; cursor: pointer; color: var(--ink-1); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); }
.gm-iconbtn:hover:not(:disabled) { border-color: var(--gm-accent); color: var(--gm-accent); }
.gm-iconbtn:disabled { opacity: .4; cursor: default; }
.gm-places { display: flex; flex-direction: column; gap: 7px; margin-top: 10px; }
.gm-place { border-radius: 15px; background: var(--glass-fill); border: 1px solid var(--glass-hairline); }
.gm-place-top { display: flex; align-items: center; gap: 7px; min-height: 44px; padding: 6px 8px 6px 12px; }
.gm-place-top > svg { width: 15px; height: 15px; flex-shrink: 0; color: var(--ink-3); }
.gm-place-top b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .9rem; font-weight: 600; }
.gm-place-btn { display: inline-flex; align-items: center; gap: 4px; min-height: 30px; padding: 0 9px; border-radius: 10px; cursor: pointer; font: inherit; font-size: .76rem; font-weight: 600; color: var(--ink-2); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); }
.gm-place-btn:hover { color: var(--ink-1); }
.gm-place-btn.is-del:hover { color: var(--gm-danger); border-color: color-mix(in srgb, var(--gm-danger) 50%, transparent); }
.gm-place-risk { display: flex; flex-direction: column; gap: 10px; padding: 2px 12px 12px; }
.gm-place-risk > div > span { display: block; margin-bottom: 6px; font-size: .68rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
.gm-switch { display: flex; align-items: center; gap: 12px; }
.gm-switch > svg { width: 18px; height: 18px; flex-shrink: 0; }
.gm-switch > div { flex: 1; min-width: 0; }
.gm-switch b { display: block; font-size: .92rem; font-weight: 600; }
.gm-switch small { display: block; margin-top: 1px; font-size: .78rem; line-height: 1.35; color: var(--ink-3); }
.gm-toggle { position: relative; width: 51px; height: 31px; flex-shrink: 0; padding: 0; border-radius: 99px; cursor: pointer; border: 0; background: color-mix(in srgb, var(--ink-3) 42%, transparent); transition: background .2s; }
.gm-toggle::after { content: ''; position: absolute; top: 2px; left: 2px; width: 27px; height: 27px; border-radius: 99px; background: #fff; box-shadow: 0 2px 6px rgba(0,0,0,.3); transition: transform .22s cubic-bezier(.22,1,.36,1); }
.gm-toggle[aria-checked='true'] { background: var(--c, #34c759); }
.gm-toggle[aria-checked='true']::after { transform: translateX(20px); }
.gm-sep { height: 1px; margin: 12px 0; background: var(--glass-hairline); }
.gm-rte { border-radius: 14px; border: 1px solid var(--glass-hairline); background: var(--gm-field); }
.gm-rte:focus-within { border-color: var(--gm-accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--gm-accent) 24%, transparent); }
.gm-rte-bar { position: relative; display: flex; align-items: center; gap: 2px; padding: 5px; border-bottom: 1px solid var(--glass-hairline); }
.gm-rte-bar > button { display: grid; place-items: center; width: 34px; height: 30px; border-radius: 9px; cursor: pointer; color: var(--ink-2); background: transparent; border: 0; }
.gm-rte-bar > button:hover { color: var(--ink-1); background: var(--glass-fill-strong); }
.gm-rte-bar > button svg { width: 15px; height: 15px; }
.gm-rte-sep { width: 1px; height: 18px; margin: 0 4px; background: var(--glass-hairline); }
.gm-rte-count { margin-left: auto; padding-right: 8px; font-size: .74rem; color: var(--ink-3); }
.gm-rte-area { min-height: 140px; max-height: 360px; overflow-y: auto; padding: 11px 13px; font-size: 15px; line-height: 1.65; color: var(--ink-1); outline: none; white-space: pre-wrap; word-break: break-word; }
.gm-rte-area:empty::before { content: attr(data-placeholder); color: var(--ink-3); pointer-events: none; }
.gm-swatches { position: absolute; top: calc(100% + 6px); left: 4px; z-index: 5; display: grid; grid-template-columns: repeat(8, 22px); gap: 8px; padding: 11px; border-radius: 16px;
  background: var(--gm-sheet); border: 1px solid var(--glass-hairline); box-shadow: var(--gm-shadow); -webkit-backdrop-filter: blur(24px) saturate(180%); backdrop-filter: blur(24px) saturate(180%); }
.gm-swatches button { width: 22px; height: 22px; padding: 0; border-radius: 99px; cursor: pointer; border: 2px solid var(--glass-hairline); transition: transform .12s; }
.gm-swatches button:hover { transform: scale(1.15); }
.gm-ts { display: flex; flex-direction: column; gap: 16px; }
.gm-ts-group { display: flex; flex-direction: column; gap: 9px; }
.gm-ts-label { margin: 0; font-size: .8rem; font-weight: 600; color: var(--ink-2); }
.gm-ts-label small { margin-left: 5px; font-weight: 500; color: var(--ink-3); }
.gm-ts-row { display: grid; grid-template-columns: 132px minmax(0, 1fr) 76px 92px; align-items: center; gap: 10px; }
.gm-ts-name { display: inline-flex; align-items: center; gap: 7px; min-width: 0; font-size: .86rem; font-weight: 600; color: var(--ink-1); }
.gm-ts-name svg { width: 16px; height: 16px; flex-shrink: 0; color: var(--ink-2); }
.gm-ts-range { -webkit-appearance: none; appearance: none; width: 100%; height: 8px; margin: 0; border-radius: 99px; cursor: pointer; outline: none;
  background: linear-gradient(90deg, var(--c) 0 var(--p), color-mix(in srgb, var(--ink-3) 30%, transparent) var(--p) 100%); }
.gm-ts-range::-webkit-slider-thumb { -webkit-appearance: none; width: 22px; height: 22px; border-radius: 99px; background: #fff; border: 0; box-shadow: 0 1px 4px rgba(0,0,0,.35), 0 0 0 1px rgba(0,0,0,.06); }
.gm-ts-range::-moz-range-thumb { width: 22px; height: 22px; border-radius: 99px; background: #fff; border: 0; box-shadow: 0 1px 4px rgba(0,0,0,.35); }
.gm-ts-range:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 4px color-mix(in srgb, var(--gm-accent) 40%, transparent); }
.gm-ts-pct { display: inline-flex; align-items: center; gap: 4px; font-size: .84rem; font-weight: 600; color: var(--ink-2); }
.gm-ts-pct .gm-input { min-height: 36px; padding: 0 8px; text-align: right; font-size: 14px; font-weight: 700; }
.gm-ts-band { display: flex; justify-content: flex-end; }
.gm-ts-band em { font-style: normal; font-size: .76rem; color: var(--ink-3); }
.gm-ts-pair { display: grid; grid-template-columns: 132px minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 10px; }
.gm-ts-pair .gm-select { min-height: 38px; }
.gm-ts-measures { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.gm-foot { position: relative; display: flex; align-items: center; gap: 10px; padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px)) 20px; border-top: 1px solid var(--glass-hairline); background: color-mix(in srgb, var(--gm-sheet) 70%, transparent); }
.gm-status { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; margin: 0; font-size: .84rem; line-height: 1.35; color: var(--ink-3); }
.gm-status svg { width: 16px; height: 16px; flex-shrink: 0; }
.gm-status.is-err { color: var(--gm-danger); }
.gm-status.is-ok { color: var(--ink-2); }
.gm-status.is-ok svg { color: #34c759; }
.gm-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 18px; border-radius: 14px; cursor: pointer; font: inherit; font-size: .92rem; font-weight: 650; white-space: nowrap; color: var(--ink-1); background: var(--glass-fill-strong); border: 1px solid var(--glass-hairline); }
.gm-btn:hover:not(:disabled) { background: var(--gm-card-2); }
.gm-btn.is-primary { color: var(--gm-accent-ink); background: var(--gm-accent); border-color: transparent; box-shadow: 0 10px 24px -10px color-mix(in srgb, var(--gm-accent) 75%, transparent); }
.gm-btn.is-primary:hover:not(:disabled) { background: var(--gm-accent); filter: brightness(1.07); }
.gm-btn:disabled { opacity: .45; cursor: not-allowed; box-shadow: none; }
.gm-spin { animation: gm-spin 1s linear infinite; }
@keyframes gm-spin { to { transform: rotate(360deg); } }
@media (max-width: 860px) {
  .gm { padding: 0; align-items: flex-end; }
  .gm-sheet { width: 100%; height: 94vh; height: 94dvh; border-radius: 26px 26px 0 0; }
  .gm-head { padding: 14px 12px 12px 16px; }
  .gm-head p { display: none; }
  .gm-body { grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 12px 12px 20px; }
  .gm-side { position: static; }
  .gm-drop { aspect-ratio: auto; min-height: 200px; }
  .gm-shot img { max-height: 46vh; }
  .gm-row, .gm-ts-measures { grid-template-columns: minmax(0, 1fr); }
  .gm-ts-row { grid-template-columns: minmax(0, 1fr) 72px 86px; row-gap: 6px; }
  .gm-ts-row .gm-ts-name { grid-column: 1 / -1; }
  .gm-ts-pair { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .gm-ts-pair .gm-ts-name { grid-column: 1 / -1; }
  .gm-foot { flex-wrap: wrap; padding: 10px 12px calc(10px + env(safe-area-inset-bottom, 0px)); }
  .gm-status { flex-basis: 100%; }
  .gm-foot .gm-btn { flex: 1; }
}
@media (prefers-reduced-motion: reduce) { .gm-toggle, .gm-toggle::after, .gm-drop, .gm-swatches button { transition: none; } }
/* key words coloured automatically (KeywordPanel) */
.gm-kw { display: grid; gap: 10px; margin-top: 12px; }
.gm-kw-head { display: flex; align-items: flex-start; gap: 11px; }
.gm-kw-head .gm-toggle { flex: 0 0 auto; margin-top: 1px; }
.gm-kw-head b { display: block; font-size: .86rem; font-weight: 650; color: var(--ink-1); }
.gm-kw-head span { display: block; margin-top: 2px; font-size: .76rem; line-height: 1.45; color: var(--ink-3); }
.gm-kw-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.gm-kw-chips span { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 99px; font-size: .76rem; font-weight: 650; color: var(--ink-1);
  background: color-mix(in srgb, var(--c) 16%, transparent); border: 1px solid color-mix(in srgb, var(--c) 48%, transparent); }
.gm-kw-chips i { width: 8px; height: 8px; border-radius: 50%; background: var(--c); }
.gm-kw-preview { padding: 10px 13px; border-radius: 14px; background: var(--gm-field); border: 1px solid var(--glass-hairline); font-size: 14px !important; color: var(--ink-1) !important; }
.gm-kw-preview::before { content: 'How it will look'; display: block; margin-bottom: 4px; font-size: .66rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
.gm-desc-preview { margin-top: 6px; font-size: .8rem; line-height: 1.5; color: var(--ink-2); }
.gm-desc-preview.is-clamped { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
${richTextCss('.gm-desc-preview', '.gm.is-light', '.gm:not(.is-light)')}
`;

/* ─────────────────────────────────────────────
   ADD / EDIT A GRAPHIC — one liquid-glass sheet, light and dark
   The graphic on the left: dropped in, chosen, or pasted (Ctrl+V), with its size and a check
   that it is the portrait shape the graphics are made in, and under it a preview of how its tags
   will read on the home page. Everything about it on the right, in glass cards in the order it is
   filled in. The risk ladder is the Thunderstorm graphic's own (TSTM to SVRE, the colours and
   labels of its key) for the graphic, its places and its thunderstorm details. Times have quick
   picks and say how long the graphic will be in force. A new graphic is kept as a draft while
   it is written, so closing the sheet loses nothing. The footer says what is still needed;
   Ctrl+Enter publishes. The sheet carries its own tokens (it renders over whichever page
   opened it) and follows the site's theme.
───────────────────────────────────────────── */
const DRAFT_KEY = 'mwuk_graphic_draft_v1', BEFORE_KEY = 'mwuk_graphic_draft_before';
const readDraft = (key = DRAFT_KEY) => {
  try { const d = JSON.parse(localStorage.getItem(key) || 'null'); return d && d.form ? d : null; } catch { return null; }
};
/* published, or thrown away: the draft goes, and one that was put aside for it (a picture dropped on the page while another graphic was
   half written) takes its place */
export const clearDraft = () => {
  try {
    const b = localStorage.getItem(BEFORE_KEY);
    if (b) { localStorage.setItem(DRAFT_KEY, b); localStorage.removeItem(BEFORE_KEY); } else localStorage.removeItem(DRAFT_KEY);
  } catch { /* storage blocked */ }
};

/* The graphics store their times as UK wall-clock strings ("2026-10-21T18:00"), which is what a
   datetime-local box reads and writes. */
const pad2 = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const parseLocal = (v) => { if (!v) return null; const d = new Date(v); return isValid(d) ? d : null; };
const spanWords = (ms) => {
  const h = ms / 36e5;
  if (h >= 47.5) return `${Math.round(h / 24)} days`;
  if (h >= 1) { const r = Math.round(h * 2) / 2; return `${r} hour${r === 1 ? '' : 's'}`; }
  return `${Math.max(1, Math.round(ms / 6e4))} min`;
};
const whenWords = (d) => d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const nextSix = (from) => { const d = new Date(from); d.setHours(6, 0, 0, 0); if (d <= from) d.setDate(d.getDate() + 1); return d; };
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/* one place, with its risk on the graphic's ladder: overall, or lowest to highest */
function PlaceRow({ loc, onRemove, onChange }) {
  const [open, setOpen] = useState(false);
  const shown = loc.overall_risk ? [loc.overall_risk] : [...new Set([loc.lowest_risk, loc.highest_risk].filter(Boolean))];
  return (
    <div className="gm-place">
      <div className="gm-place-top">
        <MapPin />
        <b title={loc.name}>{loc.name}</b>
        {shown.map((l) => <GraphicLevelPill key={l} level={l} style={{ fontSize: 10, padding: '1px 7px' }} />)}
        <button type="button" className="gm-place-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          Risk<ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
        </button>
        <button type="button" className="gm-place-btn is-del" onClick={onRemove} aria-label={`Remove ${loc.name}`}><X size={13} /></button>
      </div>
      {open && (
        <div className="gm-place-risk">
          {[['overall_risk', 'Overall'], ['lowest_risk', 'Lowest'], ['highest_risk', 'Highest']].map(([key, label]) => (
            <div key={key}>
              <span>{label}</span>
              <div className="gm-ladder">
                {IMPACT_LEVELS.map((level) => (
                  <GraphicLevelChoice key={level} level={level} small selected={normLevel(loc[key]) === level}
                    onClick={() => onChange({ ...loc, [key]: normLevel(loc[key]) === level ? null : level })} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Switch({ on, onToggle, colour, label }) {
  return <button type="button" role="switch" aria-checked={!!on} aria-label={label} className="gm-toggle" style={{ '--c': colour }} onClick={onToggle} />;
}

/** `mode` 'add' or 'edit' (`initial`: the graphic). `file`: the picture it opens with; `step`: { at, of } when several are being added in one go,
    and onMore(files) takes the others when several are chosen here. `active`: the graphics in force, for "Continues another graphic";
    `past`: every graphic, to start from; `last`: the form just published, for the next one.
    onSave(form, { correct }): `correct` changes the graphic itself, without an update. onUploadFile(file) gives the picture's address. */
export default function GraphicSheet({ mode = 'add', initial = null, file = null, step = null, last = null, onMore = null, onClose, onSave, uploading, onUploadFile, active = [], past = [], saving = false, error = '' }) {
  const { isDark } = useTheme();
  const isEdit = mode === 'edit';
  const [draft] = useState(() => (isEdit ? null : readDraft()));
  /* a picture dropped on the page is a graphic of its own: a half written one that has its picture already is put aside for it */
  const [aside, setAside] = useState(() => {
    if (!file || !draft?.form.image_url) return null;
    try { localStorage.setItem(BEFORE_KEY, JSON.stringify(draft)); } catch { return null; }
    return draft;
  });
  const [restored, setRestored] = useState(() => !!draft && !aside);
  const [editorKey, setEditorKey] = useState(0);
  const [correct, setCorrect] = useState(false);
  const [form, setForm] = useState(() => {
    if (isEdit && initial) {
      const f = formOf(initial, normLevel), n = /^update (\d+)$/i.exec(initial.forecast_update_label || '');
      return { ...f, update_label: f.update_label || `Update ${n ? Number(n[1]) + 1 : 1}` };   // the next one along, to change if it is another
    }
    return draft && !aside ? { ...newForm(), ...draft.form } : newForm();
  });
  const [placeInput, setPlaceInput] = useState('');
  const [over, setOver] = useState(false);
  const [fileNote, setFileNote] = useState('');
  const [fileInfo, setFileInfo] = useState(null);
  const [dims, setDims] = useState(null);
  const [local, setLocal] = useState('');                    // the picture itself, shown while it uploads
  const [again, setAgain] = useState(null);                  // the picture whose upload failed
  const fileRef = useRef(null);
  const titleRef = useRef(null);

  const set = (key, val) => setForm((p) => ({ ...p, [key]: val }));
  const toggleArr = (key, val) => setForm((p) => ({ ...p, [key]: p[key].includes(val) ? p[key].filter((x) => x !== val) : [...p[key], val] }));
  // removing a condition also drops its options and figures
  const toggleCondition = (c) => setForm((p) => {
    const has = p.weather_conditions.includes(c);
    const nextRanges = { ...p.condition_ranges };
    if (has) for (const r of (CONDITION_RANGES[c] || [])) delete nextRanges[r.key];
    const gone = has ? new Set(CONDITION_SUBTYPES[c] || []) : new Set();
    return {
      ...p,
      weather_conditions: has ? p.weather_conditions.filter((x) => x !== c) : [...p.weather_conditions, c],
      condition_subtypes: p.condition_subtypes.filter((s) => !gone.has(s)),
      condition_ranges: nextRanges,
    };
  });
  const setRange = (key, val) => setForm((p) => ({ ...p, condition_ranges: { ...p.condition_ranges, [key]: val } }));

  /* places: one at a time, or several pasted with commas */
  const addPlaces = () => {
    const names = placeInput.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
    if (!names.length) return;
    setForm((p) => {
      const have = new Set(p.locations_impacted.map((l) => placeName(l).toLowerCase()));
      const add = names.filter((n) => !have.has(n.toLowerCase()) && have.add(n.toLowerCase()));
      return { ...p, locations_impacted: [...p.locations_impacted, ...add.map((n) => asPlace(n))] };
    });
    setPlaceInput('');
  };

  /* the graphic: chosen, dropped or pasted */
  const takeFile = async (f) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) { setFileNote('That is not an image. Use a PNG or JPG of the graphic.'); return; }
    setFileNote(''); setAgain(null); setDims(null);
    setFileInfo({ name: f.name || 'Pasted image', size: f.size });
    setLocal((was) => { if (was) URL.revokeObjectURL(was); return URL.createObjectURL(f); });
    const url = await onUploadFile(f);
    if (url) set('image_url', url);
    else { setLocal(''); setAgain(f); }
  };
  /* several at once: the first is this graphic's, the others get their turn after it */
  const takeFiles = (list) => {
    const files = [...(list || [])], pics = files.filter((f) => f.type.startsWith('image/'));
    takeFile(pics[0] || files[0]);
    if (!isEdit && pics.length > 1) onMore?.(pics.slice(1));
  };
  const started = useRef(false);
  useEffect(() => { if (file && !started.current) { started.current = true; takeFile(file); } }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const shown = local || form.image_url;
  const takeRef = useRef(takeFiles);
  takeRef.current = takeFiles;

  /* a new graphic is kept as a draft while it is written */
  useEffect(() => {
    if (isEdit) return undefined;
    const t = setTimeout(() => {
      const json = JSON.stringify(form);
      try {
        if (json === NEW_FORM_JSON) localStorage.removeItem(DRAFT_KEY);
        else localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), form }));
      } catch { /* storage blocked: no draft */ }
    }, 400);
    return () => clearTimeout(t);
  }, [form, isEdit]);
  const startAgain = () => {
    clearDraft();
    setForm(newForm());
    setRestored(false);
    setFileInfo(null); setDims(null); setFileNote(''); setLocal(''); setAside(null);
    setEditorKey((k) => k + 1);
  };
  /* the details of an earlier graphic, or of the one just published */
  const copyFrom = (g, times) => { setForm((p) => detailsFrom(g, p, normLevel, { times })); setEditorKey((k) => k + 1); };
  const backToAside = () => { try { localStorage.removeItem(BEFORE_KEY); } catch { /* storage blocked */ } setForm({ ...newForm(), ...aside.form }); setLocal(''); setDims(null); setFileInfo(null); setAside(null); setEditorKey((k) => k + 1); };

  // an edit can still be thrown away by a stray click, so it asks; a new graphic is a draft
  const [pristine] = useState(() => JSON.stringify(form));
  const isDirty = JSON.stringify(form) !== pristine;
  const requestClose = () => {
    if (isEdit && isDirty && !window.confirm('Discard the changes to this graphic?')) return;
    onClose();
  };

  const tIn = parseLocal(form.in_force_from), tEx = parseLocal(form.expires_at);
  const badSpan = !!(tIn && tEx && tEx <= tIn);
  const pastEnd = !!(tEx && tEx.getTime() < Date.now());
  const missing = !form.title.trim() ? 'Give the graphic a title'
    : isEdit && !correct && !form.update_label?.trim() ? 'Name this update (for example Update 1)'
      : !form.image_url ? 'Add the graphic image'
        : badSpan ? 'The end time is before the start'
          : '';
  const canSave = !missing && !saving && !uploading;
  const save = () => { if (canSave) onSave(form, { correct: isEdit && correct }); };
  const saveRef = useRef(save);
  saveRef.current = save;
  const closeRef = useRef(requestClose);
  closeRef.current = requestClose;

  // The handlers are refs, so this runs on open and close only — otherwise the scroll lock
  // would be torn down and put back on every keystroke.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') closeRef.current();
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveRef.current(); }
    };
    const onPaste = (e) => {
      const f = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/'));
      if (f.length) { e.preventDefault(); takeRef.current(f); }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    if (!isEdit) setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 60);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const quickIn = [['Now', () => new Date()], ['Next hour', () => { const d = new Date(); d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); return d; }], ['06:00', () => nextSix(new Date())]];
  const base = () => tIn || new Date();
  const quickEnd = [['+6 h', () => new Date(base().getTime() + 6 * 36e5)], ['+12 h', () => new Date(base().getTime() + 12 * 36e5)], ['+24 h', () => new Date(base().getTime() + 24 * 36e5)], ['Next 06:00', () => nextSix(base())]];
  const landscape = dims && dims.w > dims.h * 1.05;

  const status = error ? { cls: 'is-err', Icon: AlertTriangle, text: error }
    : uploading ? { cls: '', Icon: Loader2, spin: true, text: 'Uploading the graphic…' }
      : missing ? { cls: '', Icon: Info, text: `${missing} to ${correct ? 'save' : 'publish'}.` }
        : { cls: 'is-ok', Icon: CheckCircle2, text: `Ready to ${correct ? 'save the correction' : isEdit ? 'publish the update' : 'publish'} · Ctrl+Enter` };

  return createPortal(
    <motion.div
      className={`gm${isDark ? '' : ' is-light'}`}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      onClick={requestClose}
    >
      <style>{GM_CSS}</style>
      <motion.div
        className="gm-sheet"
        role="dialog" aria-modal="true" aria-labelledby="gm-title"
        initial={{ opacity: 0, y: 18, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 18, scale: 0.985 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="gm-head">
          <span className="gm-badge"><ImagePlus size={19} /></span>
          <div style={{ minWidth: 0 }}>
            <h3 id="gm-title">{isEdit ? 'Edit this graphic' : 'New forecast graphic'}{step?.of > 1 && <span className="gm-step">{step.at} of {step.of}</span>}</h3>
            <p>{!isEdit ? 'Shown on the home page and in Active Graphics as soon as it is published.' : correct ? 'Changes the graphic itself. Nothing is marked as an update.' : 'The original stays on record; this publishes as an update of it.'}</p>
          </div>
          <button type="button" className="gm-x" onClick={requestClose} aria-label="Close"><X size={17} /></button>
        </header>

        <div className="gm-body">
          {/* ── the graphic and how it will read ── */}
          <aside className="gm-side">
            {shown ? (
              <div className={`gm-shot${over ? ' is-over' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); takeFiles(e.dataTransfer.files); }}>
                <img src={shown} alt="The graphic" onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
                <div className="gm-shot-bar">
                  {dims && <span className="gm-pill">{dims.w} × {dims.h}{fileInfo?.size ? ` · ${kb(fileInfo.size)}` : ''}</span>}
                  <button type="button" className="gm-pill" onClick={() => fileRef.current?.click()}><RefreshCw size={13} />Replace</button>
                  <button type="button" className="gm-pill" onClick={() => { set('image_url', ''); setLocal(''); setDims(null); setFileInfo(null); }} aria-label="Remove the image"><X size={13} /></button>
                </div>
                {uploading && <div className="gm-busy"><Loader2 size={26} className="gm-spin" />Uploading…</div>}
              </div>
            ) : (
              <button type="button" className={`gm-drop${over ? ' is-over' : ''}`} onClick={() => fileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
                onDrop={(e) => { e.preventDefault(); setOver(false); takeFiles(e.dataTransfer.files); }}>
                {uploading ? (
                  <><Loader2 size={30} className="gm-spin" style={{ color: 'var(--gm-accent)' }} /><b>Uploading…</b><span>{fileInfo?.name}</span></>
                ) : (
                  <>
                    <span className="gm-drop-icon"><Upload size={24} /></span>
                    <b>{isEdit ? 'Drop the graphic here' : 'Drop your graphics here'}</b>
                    <span>or choose a file, or paste it with <kbd>Ctrl</kbd> + <kbd>V</kbd></span>
                    <span>{isEdit ? 'PNG or JPG · portrait 1080 × 1920 works best' : 'One or several · PNG or JPG · portrait 1080 × 1920 works best'}</span>
                  </>
                )}
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" multiple={!isEdit} hidden onChange={(e) => { takeFiles(e.target.files); e.target.value = ''; }} />
            {again && <div className="gm-note is-warn"><AlertTriangle /><span>{again.name || 'The picture'} did not upload.</span><button type="button" onClick={() => takeFile(again)}>Try again</button></div>}
            {fileNote && <div className="gm-note is-warn"><AlertTriangle />{fileNote}</div>}
            {landscape && <div className="gm-note is-warn"><AlertTriangle />This image is landscape. MyWeatherUK graphics are portrait (1080 × 1920), so it will show small on phones.</div>}

            <div className="gm-card gm-preview">
              <p>How it will show</p>
              <div className="gm-tags">
                {form.weather_conditions.map((c) => <span key={c} className="gm-tag"><i style={{ background: (CONDITION_CONFIG[c] || DEFAULT_CFG).accent }} />{c}</span>)}
                {IMPACT_LEVELS.filter((l) => form.impact_levels.includes(l)).map((l) => <GraphicLevelPill key={l} level={l} />)}
                {form.is_initial_forecast && <span className="gm-tag"><i style={{ background: '#38bdf8' }} />Initial forecast</span>}
                {isEdit && !correct && form.update_label?.trim() && <span className="gm-tag"><i style={{ background: '#f59e0b' }} />{form.update_label.trim()}</span>}
              </div>
              <h5>{form.title.trim() || 'Untitled graphic'}</h5>
              {(tIn || tEx) && <small>{tIn ? `In force ${whenWords(tIn)}` : 'In force now'}{tEx ? ` → ${whenWords(tEx)}` : ''}</small>}
              {plainText(form.description) && (
                <div className="gm-desc-preview is-clamped"><RichText html={form.description} auto={form.auto_colour !== false} /></div>
              )}
            </div>
          </aside>

          {/* ── everything about it ── */}
          <div className="gm-main">
            {restored && (
              <div className="gm-note is-info">
                <Info />
                <span>Your unsaved graphic from {new Date(draft.at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })} is back where you left it.</span>
                <button type="button" onClick={startAgain}>Start again</button>
              </div>
            )}

            {aside && (
              <div className="gm-note is-info">
                <Info />
                <span>The graphic you were writing{aside.form.title?.trim() ? `, “${aside.form.title.trim()}”,` : ''} is kept for after this one.</span>
                <button type="button" onClick={backToAside}>Go back to it</button>
              </div>
            )}

            {!isEdit && (last || past.length > 0) && (
              <section className="gm-card">
                <h4><Copy />Start from another graphic</h4>
                <div className="gm-copy">
                  {last && <button type="button" className="gm-chip" onClick={() => copyFrom(last, true)}><Copy />Same details as the last one</button>}
                  {past.length > 0 && (
                    <select className="gm-select" value="" aria-label="Start from an earlier graphic" onChange={(e) => { const g = past.find((x) => x.id === e.target.value); if (g) copyFrom(g, false); }}>
                      <option value="">Copy the details of an earlier graphic…</option>
                      {past.slice(0, 40).map((g) => <option key={g.id} value={g.id}>{g.title || 'Untitled'}{g.created_date ? ` (${new Date(g.created_date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })})` : ''}</option>)}
                    </select>
                  )}
                </div>
                <p className="gm-hint">Fills in its weather, risk, places and description. The picture stays yours, and so does a title you have written.</p>
              </section>
            )}

            {isEdit && (
              <section className="gm-card">
                <h4><RefreshCw />What is this change?</h4>
                <div className="gm-kinds" role="radiogroup" aria-label="What is this change?">
                  {[[false, 'An update', 'The forecast has changed'], [true, 'A correction', 'A typo, a time or the picture']].map(([v, t, d]) => (
                    <button key={t} type="button" role="radio" aria-checked={correct === v} onClick={() => setCorrect(v)}><b>{t}</b><span>{d}</span></button>
                  ))}
                </div>
                {!correct && <div className="gm-row" style={{ marginTop: 12 }}>
                  <label className="gm-field"><span>Update name <small>required</small></span>
                    <input className="gm-input" placeholder="e.g. Update 1" value={form.update_label || ''} onChange={(e) => set('update_label', e.target.value)} />
                  </label>
                  <label className="gm-field"><span>What changed <small>optional</small></span>
                    <input className="gm-input" placeholder="e.g. Risk area moved north" value={form.update_reason || ''} onChange={(e) => set('update_reason', e.target.value)} />
                  </label>
                </div>}
              </section>
            )}

            <section className="gm-card">
              <h4><Type />Title and weather</h4>
              <label className="gm-field"><span>Title</span>
                <input ref={titleRef} className="gm-input is-big" placeholder="e.g. Thunderstorm outlook: Wednesday into Thursday" maxLength={140}
                  value={form.title} onChange={(e) => set('title', e.target.value)} />
              </label>
              <div className="gm-field" style={{ marginTop: 14 }}>
                <span>Weather <small>pick all that apply</small></span>
                <div className="gm-chips">
                  {CONDITIONS.map((c) => {
                    const cfg = CONDITION_CONFIG[c];
                    const on = form.weather_conditions.includes(c);
                    return (
                      <button key={c} type="button" className="gm-chip" aria-pressed={on} style={{ '--c': cfg.accent }} onClick={() => toggleCondition(c)}>
                        <cfg.Icon style={{ color: cfg.accent }} />{c}{on && <Check size={14} />}
                      </button>
                    );
                  })}
                </div>
              </div>
              {form.weather_conditions.filter((c) => CONDITION_SUBTYPES[c]?.length || CONDITION_RANGES[c]?.length).map((c) => {
                const cfg = CONDITION_CONFIG[c] || DEFAULT_CFG;
                return (
                  <div key={c} className="gm-sub" style={{ '--c': cfg.accent }}>
                    <b><cfg.Icon />{c}</b>
                    <div className="gm-chips">
                      {(CONDITION_SUBTYPES[c] || []).map((s) => (
                        <button key={s} type="button" className="gm-chip is-sm" aria-pressed={form.condition_subtypes.includes(s)} onClick={() => toggleArr('condition_subtypes', s)}>
                          {form.condition_subtypes.includes(s) && <Check size={12} />}{s}
                        </button>
                      ))}
                    </div>
                    {(CONDITION_RANGES[c] || []).map((r) => (
                      <label key={r.key} className="gm-field"><span>{r.label} <small>{r.unit}</small></span>
                        <input className="gm-input" placeholder={r.placeholder} value={form.condition_ranges[r.key] || ''} onChange={(e) => setRange(r.key, e.target.value)} />
                      </label>
                    ))}
                  </div>
                );
              })}
            </section>

            <section className="gm-card">
              <h4><CalendarClock />When</h4>
              <div className="gm-row">
                <label className="gm-field"><span>In force from</span>
                  <input type="datetime-local" className="gm-input" value={form.in_force_from} onChange={(e) => set('in_force_from', e.target.value)} />
                  <span className="gm-quick">
                    {quickIn.map(([t, at]) => <button key={t} type="button" onClick={() => set('in_force_from', toLocalInput(at()))}>{t}</button>)}
                    {form.in_force_from && <button type="button" onClick={() => set('in_force_from', '')}>Clear</button>}
                  </span>
                </label>
                <label className="gm-field"><span>Ends</span>
                  <input type="datetime-local" className="gm-input" value={form.expires_at} onChange={(e) => set('expires_at', e.target.value)} />
                  <span className="gm-quick">
                    {quickEnd.map(([t, at]) => <button key={t} type="button" onClick={() => set('expires_at', toLocalInput(at()))}>{t}</button>)}
                    {form.expires_at && <button type="button" onClick={() => set('expires_at', '')}>Clear</button>}
                  </span>
                </label>
              </div>
              {badSpan ? <p className="gm-span is-bad"><AlertTriangle />The end is before the start.</p>
                : pastEnd ? <p className="gm-span is-warn"><AlertTriangle />That end time has passed, so the graphic will go straight to the archive.</p>
                  : tEx ? <p className="gm-span"><Clock3 />In force {tIn ? `for ${spanWords(tEx - tIn)}` : `from publishing until ${whenWords(tEx)}`}, then it moves to the archive.</p>
                    : <p className="gm-span"><Clock3 />With no end time it stays up until you archive it.</p>}
            </section>

            <section className="gm-card">
              <h4><Gauge />Risk level{form.impact_levels.length > 0 && <em>{form.impact_levels.length} chosen</em>}</h4>
              <div className="gm-ladder">
                {IMPACT_LEVELS.map((level) => (
                  <GraphicLevelChoice key={level} level={level} range selected={form.impact_levels.includes(level)} onClick={() => toggleArr('impact_levels', level)} />
                ))}
              </div>
              <p className="gm-hint">The Thunderstorm graphic&rsquo;s own bands: the same colours and labels as its key. Pick every band the graphic shows.</p>
            </section>

            {form.weather_conditions.includes('Thunderstorms') && (
              <section className="gm-card">
                <h4><Zap />Thunderstorm details</h4>
                <ThunderstormPanel data={form.thunderstorm_data || {}} onChange={(td) => set('thunderstorm_data', td)} />
              </section>
            )}

            <section className="gm-card">
              <h4><AlignLeft />Description</h4>
              <RichTextEditor key={editorKey} value={form.description} onChange={(v) => set('description', v)} placeholder="What to expect, where and when…" />
              <KeywordPanel html={form.description} on={form.auto_colour !== false} onToggle={() => set('auto_colour', form.auto_colour === false)} />
            </section>

            <section className="gm-card">
              <h4><MapPin />Places affected{form.locations_impacted.length > 0 && <em>{form.locations_impacted.length}</em>}</h4>
              <div className="gm-add">
                <input className="gm-input" placeholder="Add a place, or several separated by commas" value={placeInput}
                  onChange={(e) => setPlaceInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPlaces(); } }} />
                <button type="button" className="gm-iconbtn" onClick={addPlaces} disabled={!placeInput.trim()} aria-label="Add the place"><Plus size={17} /></button>
              </div>
              {form.locations_impacted.length > 0 && (
                <div className="gm-places">
                  {form.locations_impacted.map((raw) => {
                    const loc = asPlace(raw);
                    return (
                      <PlaceRow key={loc.name} loc={loc}
                        onRemove={() => set('locations_impacted', form.locations_impacted.filter((l) => placeName(l) !== loc.name))}
                        onChange={(next) => set('locations_impacted', form.locations_impacted.map((l) => (placeName(l) === loc.name ? next : l)))} />
                    );
                  })}
                </div>
              )}
            </section>

            <section className="gm-card">
              <h4><Flag />Forecast type</h4>
              <div className="gm-switch">
                <Flag style={{ color: '#38bdf8' }} />
                <div><b>Initial forecast</b><small>The first forecast for this event</small></div>
                <Switch label="Initial forecast" colour="#38bdf8" on={form.is_initial_forecast}
                  onToggle={() => setForm((p) => ({ ...p, is_initial_forecast: !p.is_initial_forecast, is_continuation: false, parent_graphic_id: null }))} />
              </div>
              {!form.is_initial_forecast && (
                <>
                  <div className="gm-sep" />
                  <div className="gm-switch">
                    <RefreshCw style={{ color: '#f59e0b' }} />
                    <div><b>Continues another graphic</b><small>That graphic moves to the archive when this one publishes</small></div>
                    <Switch label="Continues another graphic" colour="#f59e0b" on={form.is_continuation}
                      onToggle={() => setForm((p) => ({ ...p, is_continuation: !p.is_continuation, parent_graphic_id: null }))} />
                  </div>
                  {form.is_continuation && (
                    <select className="gm-select" style={{ marginTop: 10 }} value={form.parent_graphic_id || ''} onChange={(e) => set('parent_graphic_id', e.target.value || null)}>
                      <option value="">Choose the graphic this continues</option>
                      {active.filter((f) => f.id !== initial?.id).map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}
                    </select>
                  )}
                </>
              )}
            </section>
          </div>
        </div>

        <footer className="gm-foot">
          <p className={`gm-status ${status.cls}`} role="status"><status.Icon className={status.spin ? 'gm-spin' : undefined} />{status.text}</p>
          <button type="button" className="gm-btn" onClick={requestClose} disabled={saving}>{isEdit ? 'Cancel' : 'Close'}</button>
          <button type="button" className="gm-btn is-primary" onClick={save} disabled={!canSave}>
            {saving ? <Loader2 size={16} className="gm-spin" /> : <Check size={16} />}
            {saving ? (correct ? 'Saving…' : 'Publishing…') : correct ? 'Save correction' : isEdit ? 'Publish update' : step && step.at < step.of ? 'Publish, then next' : 'Publish graphic'}
          </button>
        </footer>
      </motion.div>
    </motion.div>,
    document.body
  );
}
