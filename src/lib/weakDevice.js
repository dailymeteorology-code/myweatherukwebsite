/* Is this an old or a slow device (2 Jan 2027: an iPhone 8 should run the whole site well)? What is costly to draw can then be made lighter: fewer
   dots, fewer pictures a second, a still one.

   isWeakDevice()   true for few processor cores, little memory, an iPhone or iPad whose system ends at iOS 16 (the iPhone 8 and older), data saving
                    switched on, "reduce motion" on a phone or a tablet, or a device that has shown itself to be slow in this visit
   noteFrames(ms)   tell it how long a picture took on average, over a second or more: above 40 ms three times running marks the device as slow until
                    the browser is closed
   onWeak(f)        f is called once when that happens; gives back a function that takes it off again */
const KEY = 'mwuk-slow-device', waiting = new Set();
const learnt = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
let weak = null, late = 0;

/** the judgement alone, from what a browser says about itself (server/weakdevice.test.js) */
export function judge({ cores, memory, agent = '', touch = 0, calm = false, saving = false, coarse = false } = {}) {
  const apple = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touch > 1), ios = apple && Number((/(?:CPU (?:iPhone )?OS |Version\/)(\d+)/.exec(agent) || [])[1]);
  if (saving || (calm && coarse)) return true;
  if (ios) return ios <= 16;                                          // (Safari gives no memory and the same number of cores for every iPhone)
  return (cores > 0 && cores <= 2) || (memory > 0 && memory <= 2) || (coarse && cores > 0 && cores <= 4 && !(memory > 3));
}

export function isWeakDevice() {
  if (weak == null) {
    if (typeof navigator === 'undefined') return false;
    const says = (q) => !!window.matchMedia?.(q).matches;
    weak = learnt() || judge({ cores: navigator.hardwareConcurrency, memory: navigator.deviceMemory, agent: navigator.userAgent, touch: navigator.maxTouchPoints, calm: says('(prefers-reduced-motion: reduce)'), saving: !!navigator.connection?.saveData, coarse: says('(pointer: coarse)') });
  }
  return weak;
}

export function noteFrames(ms) {
  late = ms > 40 ? late + 1 : 0;
  if (late < 3 || isWeakDevice()) return;
  weak = true;
  try { sessionStorage.setItem(KEY, '1'); } catch { /* for this page only */ }
  waiting.forEach((f) => f()); waiting.clear();
}

export function onWeak(f) { waiting.add(f); return () => waiting.delete(f); }
