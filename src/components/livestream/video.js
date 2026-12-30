/* A phone's picture, straight from the phone to the stream's window (WebRTC). The server only introduces them (link.say). Each window that shows it asks for
   the picture and says how big it wants it; the phone answers with an offer. */
const ICE = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] };          // how two devices that are not on the same Wi-Fi find each other; it sees no picture

/* ── the phone's side ── */
export function createSender(link, getStream) {
  const peers = new Map();                                    // window id -> { pc, full, senders }
  const drop = (id) => { peers.get(id)?.pc.close(); peers.delete(id); };
  async function tune(p) {
    for (const s of p.pc.getSenders()) {
      if (s.track?.kind !== 'video') continue;
      const q = s.getParameters();
      if (!q.encodings?.length) q.encodings = [{}];
      const h = Math.min(s.track.getSettings().height || 1080, s.track.getSettings().width || 1920);
      Object.assign(q.encodings[0], { maxBitrate: p.full ? 9e6 : 7e5, scaleResolutionDownBy: p.full ? 1 : Math.max(1, h / 360), maxFramerate: p.full ? 60 : 20 });
      q.degradationPreference = 'maintain-resolution';
      try { await s.setParameters(q); } catch { /* an older iPhone: as it comes */ }
    }
  }
  async function greet(id, full) {
    drop(id);
    const stream = getStream();
    if (!stream) return;
    const pc = new RTCPeerConnection(ICE), p = { pc, full, wait: [] };
    peers.set(id, p);
    for (const t of stream.getTracks()) { if (t.kind === 'video') t.contentHint = 'motion'; pc.addTrack(t, stream); }
    /* the phone's own chip makes H.264: cooler, and it lasts longer; the others stay on offer behind it */
    try {
      const caps = RTCRtpSender.getCapabilities('video').codecs, first = caps.filter((c) => /h264/i.test(c.mimeType));
      for (const t of pc.getTransceivers()) if (t.sender.track?.kind === 'video') t.setCodecPreferences([...first, ...caps.filter((c) => !first.includes(c))]);
    } catch { /* as it comes */ }
    pc.onicecandidate = (e) => { if (e.candidate) link.say(id, { ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'connected') tune(p); if (pc.connectionState === 'failed') drop(id); };
    await pc.setLocalDescription(await pc.createOffer());
    link.say(id, { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  }
  const stop = link.hear(async (m) => {
    if (m.k !== 'say') return;
    const { from, data } = m;
    if (data?.want) { greet(from, data.want === 'full').catch(() => drop(from)); return; }
    const p = peers.get(from);
    if (!p) return;
    try {
      if (data.sdp) { await p.pc.setRemoteDescription(data.sdp); for (const c of p.wait.splice(0)) await p.pc.addIceCandidate(c); tune(p); }
      else if (data.ice) { if (p.pc.remoteDescription) await p.pc.addIceCandidate(data.ice); else p.wait.push(data.ice); }
      else if (data.bye) drop(from);
    } catch { drop(from); }
  });
  return {
    /* another lens, or the microphone on or off: the new track takes the old one's place without a gap; one that was not there needs a new hello */
    swap: async (stream) => {
      for (const [id, p] of peers) {
        for (const kind of ['video', 'audio']) {
          const t = stream.getTracks().find((x) => x.kind === kind) || null, s = p.pc.getSenders().find((x) => x.track?.kind === kind || (x.kindWas === kind));
          if (s) { s.kindWas = kind; await s.replaceTrack(t).catch(() => {}); } else if (t) { greet(id, p.full); break; }
        }
        tune(p);
      }
    },
    watching: () => [...peers.values()].filter((p) => p.pc.connectionState === 'connected').length,
    stop: () => { stop(); for (const id of [...peers.keys()]) drop(id); },
  };
}

/* ── the stream's side: every phone there is, connected and kept so, ready before its scene comes on ── */
export function createReceiver(link, full = true) {
  const cams = new Map(), subs = new Set();                    // phone's connection id -> { pc, stream, state, device }
  let snap = {};
  const tell = () => { snap = Object.fromEntries([...cams.values()].filter((c) => c.stream).map((c) => [c.device, { stream: c.stream, state: c.state, id: c.id }])); subs.forEach((f) => f()); };
  const drop = (id) => { const c = cams.get(id); if (!c) return; clearTimeout(c.timer); c.pc?.close(); cams.delete(id); };
  function ask(id, device) {
    const had = cams.get(id);
    had?.pc?.close(); clearTimeout(had?.timer);
    const c = { id, device, pc: null, stream: had?.stream || null, state: 'joining', wait: [], tries: (had?.tries || 0) + 1 };
    cams.set(id, c);
    link.say(id, { want: full ? 'full' : 'small' });
    c.timer = setTimeout(() => { if (cams.get(id) === c && c.state !== 'on') ask(id, device); }, Math.min(20e3, 6000 + c.tries * 2000));
    tell();
  }
  function answer(c) {
    const pc = new RTCPeerConnection(ICE);
    c.pc = pc;
    pc.ontrack = (e) => {
      try { e.receiver.jitterBufferTarget = 60; } catch { /* as it comes */ }
      c.stream = e.streams[0] || new MediaStream([e.track]); tell();
    };
    pc.onicecandidate = (e) => { if (e.candidate) link.say(c.id, { ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      if (cams.get(c.id) !== c || c.pc !== pc) return;
      const s = pc.connectionState;
      c.state = s === 'connected' ? 'on' : s === 'connecting' || s === 'new' ? 'joining' : 'lost';
      if (s === 'connected') { clearTimeout(c.timer); c.tries = 0; }
      if (s === 'failed') ask(c.id, c.device);
      if (s === 'disconnected') { clearTimeout(c.timer); c.timer = setTimeout(() => { if (c.state !== 'on') ask(c.id, c.device); }, 3500); }
      tell();
    };
    return pc;
  }
  const deaf = link.hear(async (m) => {
    if (m.k !== 'say' || m.as !== 'camera') return;
    const c = cams.get(m.from);
    if (!c) return;
    try {
      if (m.data.sdp) {
        c.pc?.close(); const pc = answer(c);
        await pc.setRemoteDescription(m.data.sdp);
        for (const i of c.wait.splice(0)) await pc.addIceCandidate(i).catch(() => {});
        await pc.setLocalDescription(await pc.createAnswer());
        link.say(m.from, { sdp: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      } else if (m.data.ice) { if (c.pc?.remoteDescription) await c.pc.addIceCandidate(m.data.ice); else c.wait.push(m.data.ice); }
      else if (m.data.again) ask(m.from, m.device);
    } catch { /* asked for again by the timer */ }
  });
  const look = () => {
    const there = new Map(link.get().who.filter((w) => w.as === 'camera').map((w) => [w.id, w]));
    let gone = false;
    for (const id of [...cams.keys()]) if (!there.has(id)) { drop(id); gone = true; }
    for (const [id, w] of there) if (!cams.has(id)) ask(id, w.device);
    if (gone) tell();
  };
  const un = link.subscribe(look);
  look();
  return { get: () => snap, subscribe: (f) => { subs.add(f); return () => subs.delete(f); }, stop: () => { un(); deaf(); for (const id of [...cams.keys()]) { link.say(id, { bye: 1 }); drop(id); } } };
}
