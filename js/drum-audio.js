/* The song, and what time it is in the song.
 *
 * The game used to stream each song through an <audio> element and work out
 * the time from element.currentTime. That number is a guess: phones update it
 * in steps, iPhones report where the player has read to and not what is
 * coming out, and a jump in an MP3 can land somewhere other than where it
 * says. The charts were within three milliseconds of the drums all along and
 * the notes were still off the music.
 *
 * So the song is decoded first and played from memory, on the sound card's
 * own clock. There is nothing to estimate: sample N plays at time N. It costs
 * a moment of loading and about a megabyte of memory per three seconds, and
 * the notes are on the drums on every phone, after every pause and skip.
 *
 * The drums are a second track laid exactly over the first, so they can be
 * taken out of the mix when you miss and pushed when you hit. That is the
 * sound your playing makes: the record's own drums, in time by construction,
 * instead of a click that comes back late from every tap.
 *
 * The element is still here for practice speeds, which need the pitch kept,
 * and for a phone that cannot hold a decoded song. */

/* How far the drums in the decoded audio sit from where the chart says they
 * are, in seconds. Encoders pad the front of an MP3 and not every browser
 * trims the same amount, which would put a whole song 25 to 50 ms out on that
 * browser only. So look: average the attack around the loudest snares and
 * cymbals and find the moment they really land. Zero when there is no clear
 * answer. Pure, so the test can hand it a shifted song. */
export function findShift(data, rate, notes, reach = 0.08) {
  const hits = notes.filter((n) => n.lane !== 'kick' && n.t > 0.3)
    .sort((a, b) => (b.v || 0) - (a.v || 0)).slice(0, 160);
  if (hits.length < 24) return 0;
  const hop = Math.max(1, Math.round(rate / 1000)), W = Math.round(reach * 1000);
  const sum = new Float64Array(2 * W + 1), e = new Float64Array(2 * W + 9);
  for (const n of hits) {
    const at = Math.round(n.t * rate) - (W + 4) * hop;
    if (at < 1 || at + e.length * hop >= data.length) continue;
    for (let i = 0; i < e.length; i++) {
      let s = 0;
      // The difference between neighbours is a cheap high-pass: attacks, not bass.
      for (let k = at + i * hop, end = k + hop; k < end; k++) { const d = data[k] - data[k - 1]; s += d * d; }
      e[i] = Math.log(s / hop + 1e-9);
    }
    for (let i = 0; i <= 2 * W; i++) {
      const rise = (e[i + 4] + e[i + 5] + e[i + 6]) - (e[i + 1] + e[i + 2] + e[i + 3]);
      if (rise > 0) sum[i] += Math.min(rise, 12);
    }
  }
  let top = 0;
  for (let i = 1; i <= 2 * W; i++) if (sum[i] > sum[top]) top = i;
  let second = 0;
  for (let i = 0; i <= 2 * W; i++) if (Math.abs(i - top) > 12 && sum[i] > second) second = sum[i];
  if (!(sum[top] > second * 1.25)) return 0;
  const ms = top - W;
  return Math.abs(ms) < 6 ? 0 : ms / 1000;
}

/* How loud the drum track sits inside the mix, so taking it out takes out
 * exactly the drums. Least squares over the middle of the song. */
export function drumLevel(mix, drums, rate, shift = 0) {
  const n = Math.min(mix.length, drums.length), len = Math.min(n, Math.round(rate * 20));
  const from = Math.max(0, (n - len) >> 1), off = Math.round(shift * rate);
  let a = 0, b = 0;
  for (let i = from; i < from + len; i += 3) {
    const d = drums[i] || 0, m = mix[i + off] || 0;
    a += m * d; b += d * d;
  }
  const g = b > 0 ? a / b : 0;
  return g > 0.2 && g < 6 ? g : 0;
}

const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
const nav = typeof navigator === 'undefined' ? {} : navigator;
const appleTouch = /iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);

export function makeSong(el) {
  let ctx = null, bus = null, tone = null, drumGain = null, analyser = null, elNode = null, quiet = null;
  let mix = null, drums = null, level = 0, shift = 0, drumShift = 0;
  let mode = 'none', url = '', job = 0, srcs = [];
  let playing = false, from = 0, rate = 1, t0 = 0;          // memory playback: song time `from` is at context time t0
  let baseC = 0, baseW = 0, lastC = -1;                     // the context clock, smoothed against the page clock
  let elMedia = 0, elWall = 0, elLast = -1;
  const wall = () => performance.now() / 1000;
  const song = {
    onended: null, onstopped: null, progress: null,
    get ctx() { return ctx; }, get mode() { return mode; }, get playing() { return playing; },
    get analyser() { return analyser; }, get hasDrums() { return !!drums && level > 0; },
    get shift() { return shift; }
  };

  function graph() {
    if (ctx || ctx === false) return ctx;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      ctx = new Ctx({ latencyHint: 'interactive' });
      bus = ctx.createGain(); bus.gain.value = 0.86;         // room for the drums to jump out on a hit
      tone = ctx.createBiquadFilter(); tone.type = 'highshelf'; tone.frequency.value = 5200; tone.gain.value = 0;
      drumGain = ctx.createGain(); drumGain.gain.value = 0;
      analyser = ctx.createAnalyser(); analyser.fftSize = 256; analyser.smoothingTimeConstant = 0.72;
      drumGain.connect(bus); bus.connect(tone); tone.connect(analyser); analyser.connect(ctx.destination);
      ctx.onstatechange = () => { if (playing && ctx.state !== 'running' && song.onstopped) song.onstopped(); };
    } catch (e) { ctx = false; }
    return ctx;
  }

  /* Inside a tap: the only place a phone lets sound start. An iPhone also
   * plays page sound only with the ring switch on, unless the page says it is
   * music, or an element is already playing. */
  song.unlock = () => {
    graph();
    if (!ctx) return;
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
      else if (appleTouch && !quiet) {
        quiet = new Audio(SILENCE); quiet.loop = true; quiet.setAttribute('playsinline', '');
        const p = quiet.play(); if (p && p.catch) p.catch(() => {});
      }
    } catch (e) {}
    if (ctx.state !== 'running') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
  };

  const decode = (buf) => new Promise((ok, no) => {
    const p = ctx.decodeAudioData(buf, ok, no);
    if (p && p.catch) p.catch(no);
  });
  async function fetchAll(src, tell) {
    const r = await fetch(src);
    if (!r.ok) throw new Error('the song came back ' + r.status);
    const total = Number(r.headers.get('content-length')) || 0;
    if (!r.body || !r.body.getReader || !total || !tell) return r.arrayBuffer();
    const out = new Uint8Array(total), rd = r.body.getReader();
    let at = 0;
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      if (at + value.length > total) return (await fetch(src)).arrayBuffer();     // compressed on the way: length is no guide
      out.set(value, at); at += value.length; tell(at / total);
    }
    return out.buffer.slice(0, at);
  }
  function loadElement(src) {
    return new Promise((ok, no) => {
      const timer = setTimeout(() => done(new Error('the track did not start loading within 30 seconds')), 30000);
      function done(err) {
        clearTimeout(timer);
        el.removeEventListener('loadedmetadata', good); el.removeEventListener('error', bad);
        if (err) no(err); else ok();
      }
      const good = () => done();
      const bad = () => done(new Error('the browser could not play that file' + (el.error ? ' (media error ' + el.error.code + ')' : '')));
      el.addEventListener('loadedmetadata', good); el.addEventListener('error', bad);
      el.src = src; el.load();
    });
  }

  /* Get a song ready. opts: notes (to line it up), drums (its drum track),
   * tell(0..1) while it downloads, stream to force the element. */
  song.load = async (src, opts = {}) => {
    song.stop();
    if (mode === 'memory' && url === src && mix && !opts.stream) return;    // a restart: its drums may still be on the way
    const mine = ++job;
    const slowPhone = navigator.deviceMemory && navigator.deviceMemory <= 1;
    mix = drums = null; level = shift = drumShift = 0; url = src;
    graph();
    if (ctx && !opts.stream && !slowPhone) {
      try {
        const got = await decode(await fetchAll(src, opts.tell));
        if (mine !== job) return;
        mix = got;
        if (opts.notes) shift = findShift(mix.getChannelData(0), mix.sampleRate, opts.notes);
        mode = 'memory';
        if (opts.drums) addDrums(opts.drums, opts.notes, mine);
        return;
      } catch (e) {
        if (mine !== job) return;
        console.warn('[drum game] playing from the stream instead:', e && e.message);
      }
    }
    mix = null; mode = 'stream';
    await loadElement(src);
  };
  /* The drum track is a megabyte of its own, so the song does not wait for
   * it: it slips in underneath when it arrives. */
  async function addDrums(src, notes, mine) {
    try {
      const d = await decode(await fetchAll(src));
      if (mine !== job || !mix) return;
      drumShift = notes ? findShift(d.getChannelData(0), d.sampleRate, notes) : 0;
      level = drumLevel(mix.getChannelData(0), d.getChannelData(0), mix.sampleRate, shift - drumShift);
      drums = d;
      if (playing && mode === 'memory') feed(drums, drumShift, drumGain, ctx.currentTime + 0.05);
    } catch (e) { drums = null; }
  }

  /* Start a buffer so that song time `from` comes out at context time t0. */
  function feed(buf, lead, into, when) {
    const s = ctx.createBufferSource();
    s.buffer = buf; s.connect(into);
    const at = from + (when - t0) + lead;
    if (at >= 0) s.start(when, at); else s.start(when - at, 0);
    srcs.push(s);
    return s;
  }

  function readClock() {
    const c = ctx.currentTime, w = wall();
    if (c !== lastC) {
      // The context moves in blocks. Ease onto it, and only jump if the page slept.
      const err = c - (baseC + w - baseW);
      if (lastC < 0 || Math.abs(err) > 0.12) { baseC = c; baseW = w; } else baseC += err * 0.06;
      lastC = c;
    }
    return baseC + w - baseW;
  }

  /* The same clock with no song on it, for lining up the sound. Read it every
   * frame while it matters: it settles by being looked at. */
  song.clock = (fresh) => { if (fresh) lastC = -1; return readClock(); };

  /* Play from a point in the song, at a speed. A point before zero is a
   * run-up in silence. Resolves true once sound is really moving. */
  song.play = async (at, speed = 1) => {
    song.stop();
    const mine = job;
    song.unlock();
    song.setDrums('in');
    rate = speed;
    if (mode === 'memory' && speed === 1) {
      if (ctx.state !== 'running') {
        await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 2500))]);
        if (ctx.state !== 'running' || mine !== job) return false;
      }
      from = at; t0 = ctx.currentTime + 0.06; lastC = -1; readClock();
      const s = feed(mix, shift, bus, t0);
      s.onended = () => { if (playing && srcs.includes(s) && song.onended) song.onended(); };
      if (drums) feed(drums, drumShift, drumGain, t0);
      playing = true;
      return true;
    }
    // From the element.
    if (!el.src || !el.src.endsWith(encodeURI(url).replace(/^\//, ''))) await loadElement(url);
    if (ctx && !elNode) { try { elNode = ctx.createMediaElementSource(el); elNode.connect(bus); } catch (e) {} }
    const start = Math.max(0, at);
    try { el.currentTime = start; } catch (e) {}
    el.playbackRate = speed;
    try { el.preservesPitch = el.webkitPreservesPitch = true; } catch (e) {}
    el.onended = () => { if (playing && song.onended) song.onended(); };
    try { await el.play(); } catch (e) { return false; }
    // It says it is playing before it is. Wait for the position to move.
    const began = wall();
    while (!(el.currentTime > start + 0.001 && !el.seeking)) {
      if (wall() - began > 8 || mine !== job) return false;
      await new Promise(requestAnimationFrame);
    }
    elMedia = el.currentTime; elWall = wall(); elLast = -1; playing = true;
    return true;
  };

  song.stop = () => {
    const at = playing ? song.time() : null;
    playing = false;
    for (const s of srcs) { s.onended = null; try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} }
    srcs = [];
    try { el.pause(); } catch (e) {}
    return at;
  };

  /* Seconds into the song at the point the sound card has reached. What you
   * hear is this less the output delay, which the page takes off. */
  song.time = () => {
    if (!playing) return from;
    if (mode === 'memory' && rate === 1) return from + readClock() - t0;
    const m = el.currentTime, now = () => elMedia + (wall() - elWall) * rate;
    if (el.paused) { elMedia = m; elWall = wall(); return m; }
    if (m !== elLast) {
      const err = m - now();
      if (elLast < 0 || Math.abs(err) > 0.25) { elMedia = m; elWall = wall(); } else elMedia += err * 0.08;
      elLast = m;
    }
    return now();
  };
  song.exact = () => (playing && mode === 'memory' && rate === 1 ? from + ctx.currentTime - t0 : el.currentTime);
  song.died = () => playing && ((mode === 'memory' && rate === 1) ? ctx.state !== 'running' : el.paused && !el.ended);

  /* The drums answer to you: 'hit' pushes them, 'miss' takes them out and
   * lets them creep back, 'in' is the record as it was made. */
  song.setDrums = (what) => {
    if (!ctx) return;
    const t = ctx.currentTime, g = drumGain.gain, s = tone.gain;
    g.cancelScheduledValues(t); s.cancelScheduledValues(t);
    if (what === 'miss') {
      g.setTargetAtTime(-0.92 * level, t, 0.012); s.setTargetAtTime(-9, t, 0.012);
      g.setTargetAtTime(0, t + 1.1, 0.25); s.setTargetAtTime(0, t + 1.1, 0.25);
    } else if (what === 'hit') {
      g.setTargetAtTime(0.45 * level, t, 0.004); s.setTargetAtTime(0, t, 0.004);
      g.setTargetAtTime(0, t + 0.09, 0.06);
    } else { g.setTargetAtTime(0, t, 0.01); s.setTargetAtTime(0, t, 0.01); }
  };

  /* Milliseconds between the sound card's clock and your ear, as far as the
   * browser knows. Safari does not say, so an iPhone gets the usual figure
   * for its own speaker. */
  song.latency = () => {
    if (!ctx) return 0;
    const o = ctx.outputLatency;
    if (o > 0 && o < 0.6) return o * 1000;
    return ((ctx.baseLatency > 0 && ctx.baseLatency < 0.2 ? ctx.baseLatency : 0.006) + (appleTouch ? 0.018 : 0.008)) * 1000;
  };
  return song;
}
