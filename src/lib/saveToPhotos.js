/* Pictures go to Photos (30 Dec 2026, the user: "when pressing download anywhere on the app/ website it saves to photos, not a file, which then you
   have to press save to photos").

   Every download on the site is a link with a `download` name that is clicked. On an iPhone or iPad that makes a file in Files. Here each of them, the
   ones made later too, is caught in one place: a picture (or a film that Photos takes) is handed to the system instead, whose sheet has "Save Image",
   and that goes straight into Photos. A web page may not write there without that press: Apple allows it to no website. When the picture took so long to
   draw that the press before it no longer counts, a small card asks for one. Android keeps the plain download, which its gallery shows by itself;
   computers keep theirs. */

const PICTURE = /\.(jpe?g|png|gif|webp|heic|mp4|mov)$/i;
const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime' };

/** An iPhone or iPad (which calls itself a Mac, but has a touch screen). */
export const isApple = (n = navigator) => /iP(hone|ad|od)/.test(n.userAgent) || (/Mac/.test(n.platform || n.userAgent) && n.maxTouchPoints > 1);
/** Whether a download of this name is one for Photos. */
export const forPhotos = (name, n = navigator) => PICTURE.test(name || '') && isApple(n) && typeof n.share === 'function' && typeof n.canShare === 'function';

const kept = new Map();                                    // the pictures behind the page's own addresses: they can be let go of before they are read
async function blobOf(href) { return kept.get(href) || (await fetch(href)).blob(); }

let card = null;
const away = () => { card?.remove(); card = null; };
/* the picture is ready but needs a press of its own */
function ask(file) {
  away();
  const url = URL.createObjectURL(file), el = (tag, css, more = {}) => Object.assign(document.createElement(tag), more, { style: css });
  card = el('div', 'position:fixed;z-index:2147483000;left:12px;right:12px;bottom:calc(14px + env(safe-area-inset-bottom,0px));max-width:420px;margin:0 auto;display:flex;align-items:center;gap:12px;padding:12px;border-radius:22px;color:#fff;background:#1c222e;box-shadow:0 12px 40px rgba(0,0,0,.5),inset 0 0 0 1px rgba(255,255,255,.12);font:600 15px/1.3 -apple-system,system-ui,sans-serif');
  card.setAttribute('role', 'dialog');
  const film = file.type.startsWith('video/');
  const pic = el(film ? 'video' : 'img', 'width:52px;height:64px;object-fit:cover;border-radius:10px;flex:none;background:#0b0f17', { src: url });
  const text = el('span', 'flex:1;min-width:0', { textContent: film ? 'Your video is ready' : 'Your picture is ready' });
  const go = el('button', 'min-height:44px;padding:0 16px;border:0;border-radius:99px;font:700 15px/1 inherit;font-family:inherit;color:#fff;background:#0a84ff', { type: 'button', textContent: 'Save to Photos' });
  const x = el('button', 'width:36px;height:44px;border:0;border-radius:99px;font-size:20px;color:#fff;background:none;opacity:.8', { type: 'button', textContent: '×' });
  x.setAttribute('aria-label', 'Close');
  x.onclick = away;
  go.onclick = () => navigator.share({ files: [file] }).then(away, (e) => { if (e.name === 'AbortError') away(); });
  card.append(pic, text, go, x);
  document.body.append(card);
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60e3);
}

/** Hand a picture to the system. False when it does not take it: then it is downloaded as before. */
export async function toPhotos(href, name) {
  const blob = await blobOf(href), end = /\.(\w+)$/.exec(name)[1].toLowerCase();
  const file = new File([blob], name, { type: blob.type || TYPES[end] });
  if (!navigator.canShare({ files: [file] })) return false;
  try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') ask(file); }        // put away again: nothing more to do
  return true;
}

export function catchDownloads() {
  if (!forPhotos('a.jpg')) return;
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (o) => {
    const url = make(o);
    if (o instanceof Blob && /^(image|video)\//.test(o.type)) { kept.set(url, o); setTimeout(() => kept.delete(url), 60e3); }
    return url;
  };
  const press = HTMLAnchorElement.prototype.click;
  const take = (a) => { const { href, download } = a; toPhotos(href, download).then((ok) => { if (!ok) press.call(plain(href, download)); }, () => press.call(plain(href, download))); };
  const plain = (href, download) => Object.assign(document.createElement('a'), { href, download });
  HTMLAnchorElement.prototype.click = function click() { if (forPhotos(this.download)) take(this); else press.call(this); };
  /* a link of the page itself, pressed by a finger */
  document.addEventListener('click', (e) => {
    const a = e.isTrusted && e.target.closest?.('a[download]');
    if (!a || !forPhotos(a.download)) return;
    e.preventDefault();
    take(a);
  }, true);
}
