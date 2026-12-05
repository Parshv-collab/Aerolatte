// The gate of sponge.com.ua (owner, 29.10.2026): the ground and the fog
// alone, a loading line, then two buttons — in with the music or without.
// The press starts the sound (browsers only allow it from a press) and the
// creature's entrance; the page's own text comes in once it stands in place.
//
// Sound: the creature's roars, one after another in random order without end;
// with the music, the music under them too, and a thin equaliser line in the
// corner — the same grain line as the buttons' border — that mutes on a press.
//
//   import { boot } from './gate.js';
//   boot({ root, models, backdrop, audio: '/assets/creature/audio/', grain });
import { mount } from './creature.js';
import { pages } from './nav.js';

const ROARS = 4;
// The first roar lands while the creature is turning in, not after.
const FIRST_ROAR_AT = 2.6;

function sound(base, withMusic) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  const master = ctx.createGain();
  // ?mute=1: the whole path runs (analysers, the equaliser, the jaw) but
  // nothing reaches the speakers — for checking the page without a roar in
  // the room.
  const silent = new URLSearchParams(location.search).has('mute');
  if (silent) master.gain.value = 0;
  master.connect(ctx.destination);

  // The music path is always there (owner, 29.10.2026): entered without
  // music, the equaliser stands flat and a press on it starts the music.
  // play() runs synchronously inside a press — the gate's or the
  // equaliser's — because Safari lets an element play only there.
  const music = new Audio(base + 'music.mp3');
  music.loop = true;
  music.preload = withMusic ? 'auto' : 'none';
  const src = ctx.createMediaElementSource(music);
  const musicGain = ctx.createGain();
  musicGain.gain.value = 0;
  const musicAn = ctx.createAnalyser();
  musicAn.fftSize = 256;
  musicAn.smoothingTimeConstant = 0.8;
  src.connect(musicGain).connect(musicAn).connect(master);
  let musicOn = false;
  function startMusic() {
    ctx.resume().catch(() => {});
    if (!musicOn) {
      musicOn = true;
      musicGain.gain.cancelScheduledValues(ctx.currentTime);
      musicGain.gain.setValueAtTime(0, ctx.currentTime);
      musicGain.gain.linearRampToValueAtTime(0.62, ctx.currentTime + 3);
    }
    if (music.paused) music.play().catch(() => {});
  }
  function unlockAudio() {
    ctx.resume().catch(() => {});
    if (musicOn && music.paused && !muted) music.play().catch(() => {});
  }
  if (withMusic) startMusic();
  ctx.resume().catch(() => {});

  const roarBus = ctx.createGain();
  roarBus.gain.value = 0.9;
  const roarAn = ctx.createAnalyser();
  roarAn.fftSize = 512;
  roarBus.connect(roarAn).connect(master);
  const wave = new Float32Array(roarAn.fftSize);

  let buffers = [], last = -1, stopped = false;
  const loading = Promise.all(
    Array.from({ length: ROARS }, (_, i) =>
      fetch(`${base}roar-${i + 1}.mp3`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)),
    ),
  ).then((b) => (buffers = b));

  // One after another, never the same twice running, a breath between.
  function next() {
    if (stopped || !buffers.length) return;
    let i;
    do i = Math.floor(Math.random() * buffers.length); while (i === last && buffers.length > 1);
    last = i;
    const s = ctx.createBufferSource();
    s.buffer = buffers[i];
    s.connect(roarBus);
    s.onended = () => setTimeout(next, 250 + Math.random() * 900);
    s.start();
  }
  loading.then(() => setTimeout(next, FIRST_ROAR_AT * 1000));

  // A hidden tab goes quiet; the reader's own mute stays as they left it.
  let muted = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) ctx.suspend();
    else if (!muted) ctx.resume();
  });

  return {
    ctx,
    master,
    musicGain,
    roarBus,
    musicAnalyser: musicAn,
    silent,
    get musicPaused() { return music.paused; },
    unlock: unlockAudio,
    setExploreMix(inExplore) {
      const now = ctx.currentTime;
      const dur = 1.4;
      if (musicOn) {
        musicGain.gain.cancelScheduledValues(now);
        musicGain.gain.setValueAtTime(musicGain.gain.value, now);
        musicGain.gain.linearRampToValueAtTime(inExplore ? 0.0 : 0.62, now + dur);
      }
      roarBus.gain.cancelScheduledValues(now);
      roarBus.gain.setValueAtTime(roarBus.gain.value, now);
      roarBus.gain.linearRampToValueAtTime(inExplore ? 0.0 : 0.9, now + 0.8);
    },
    startMusic,
    get musicOn() { return musicOn; },
    // Loudness of the roar now sounding, 0..~0.5 (RMS of the waveform).
    roarLevel() {
      roarAn.getFloatTimeDomainData(wave);
      let s = 0;
      for (let i = 0; i < wave.length; i++) s += wave[i] * wave[i];
      return Math.sqrt(s / wave.length);
    },
    toggle() {
      muted = !muted;
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(muted || silent ? 0 : 1, ctx.currentTime, 0.15);
      if (!muted) ctx.resume();
      return muted;
    },
    get muted() { return muted; },
  };
}

// The equaliser: one thin line across a small box, its height at each point
// from the music's spectrum (log-spaced), drawn in the grain so it breaks
// like the buttons' border. Flat but still breathing when muted.
function equaliser(btn, an, grainUrl, isMuted) {
  const cv = btn.querySelector('canvas');
  const g = cv.getContext('2d');
  const bins = new Uint8Array(an.frequencyBinCount);
  const pts = 28;
  const level = new Float32Array(pts);
  let pattern = null;
  const img = new Image();
  img.onload = () => (pattern = g.createPattern(img, 'repeat'));
  img.src = grainUrl;
  function draw(t) {
    requestAnimationFrame(draw);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = cv.clientWidth, H = cv.clientHeight;
    // Whole pixels: with a fractional scale the size never matched and the
    // canvas was reallocated — and cleared — every frame.
    const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    an.getByteFrequencyData(bins);
    const quiet = isMuted();
    for (let i = 0; i < pts; i++) {
      // Log spacing: the low end, where the music lives, gets most points.
      const f = Math.floor(Math.pow(i / pts, 1.9) * bins.length * 0.7);
      const v = quiet ? 0 : bins[f] / 255;
      level[i] += (v - level[i]) * (v > level[i] ? 0.45 : 0.12);
    }
    g.beginPath();
    for (let i = 0; i <= pts; i++) {
      const x = (i / pts) * W;
      const a = level[Math.min(i, pts - 1)];
      const wob = Math.sin(t / 420 + i * 0.9) * 0.9;
      const y = H / 2 + (i % 2 ? -1 : 1) * a * (H / 2 - 2) + wob;
      if (i === 0) g.moveTo(x, y);
      else {
        const px = ((i - 0.5) / pts) * W;
        g.quadraticCurveTo(px, y, x, y);
      }
    }
    g.lineWidth = 1;
    g.strokeStyle = pattern || 'rgba(255,255,255,.8)';
    g.stroke();
  }
  requestAnimationFrame(draw);
}

// Cloud reveal of the buttons: a turbulence mask whose cut-off rises, so they
// condense out of noise instead of fading in.
function reveal(el, ms) {
  const f = document.getElementById('gate-cloud-a');
  if (!f || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.style.filter = ''; return; }
  const t0 = performance.now();
  el.style.filter = 'url(#gate-cloud)';
  (function step(now) {
    const k = Math.min(1, (now - t0) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    f.setAttribute('intercept', String(-3 + e * 4.2));
    if (k < 1) requestAnimationFrame(step);
    else el.style.filter = '';
  })(t0);
}

export function boot(opts) {
  const gate = document.getElementById('gate');
  const load = gate.querySelector('.gate-load');
  const fill = gate.querySelector('.gl-fill');
  const cta = gate.querySelector('.gate-cta');
  const eq = document.getElementById('eq');
  let snd = null, scene = null, ready = false;

  // Hover border spreads from where the pointer came in.
  for (const b of document.querySelectorAll('.bl')) {
    b.addEventListener('pointerenter', (e) => {
      const r = b.getBoundingClientRect();
      b.style.setProperty('--mx', ((e.clientX - r.left) / r.width) * 100 + '%');
      b.style.setProperty('--my', ((e.clientY - r.top) / r.height) * 100 + '%');
    });
  }

  // The wordmark fills left to right: what is shown chases what has loaded,
  // eased, and is held back so the fill never takes under MIN_FILL seconds
  // even when everything comes from the cache (owner, 29.10.2026).
  const MIN_FILL = 2;
  const t0 = performance.now();
  let loaded = 0, shown = 0, last = t0;
  (function fillStep(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const cap = Math.min(loaded, (now - t0) / 1000 / MIN_FILL);
    shown += (cap - shown) * (1 - Math.exp(-dt * 4.5));
    if (cap >= 1 && shown > 0.995) shown = 1;
    fill.style.clipPath = `inset(0 ${(100 - shown * 100).toFixed(2)}% 0 0)`;
    load.setAttribute('aria-valuenow', String(Math.round(shown * 100)));
    if (shown < 1) return requestAnimationFrame(fillStep);
    // Full: a beat, the wordmark dissolves, the buttons condense in its place.
    setTimeout(() => {
      ready = true;
      load.classList.add('is-done');
      enterSite(true);
    }, 450);
  })(t0);

  const sceneReady = mount(opts.root, {
    models: opts.models,
    backdrop: opts.backdrop,
    watch: document.querySelector('.first'),
    // Fog over the text: a layer above it, see creature.js.
    // ?noveil: without it — for checking a symptom on someone else's screen.
    veil: new URLSearchParams(location.search).has('noveil') ? null : { parent: document.body, alpha: 0.18 },
    roarLevel: () => (snd ? snd.roarLevel() : 0),
    onProgress(p) { loaded = p; },
    onEntered() {
      document.documentElement.classList.add('is-in');
    },
  });
  // No WebGL, a failed load: no gate to stand at — straight to the page.
  sceneReady.then(
    (s) => (scene = window.__creature = s),
    (e) => {
      console.warn('creature:', e);
      gate.hidden = true;
      document.documentElement.classList.add('is-in');
    },
  );

  async function enterSite(withMusic) {
    if (!ready || snd) return;
    snd = sound(opts.audio, withMusic);
    document.documentElement.classList.add('is-entering');
    gate.setAttribute('aria-hidden', 'true');
    let sc = scene;
    if (!sc) { try { sc = await sceneReady; } catch {} }
    // The pages: home lets the creature in; a deep link opens its page at once.
    const nav = pages({ scene: sc, data: opts.pages });
    if (nav.start()) sc?.enter();

    // Lazy-load the CRT monitor room on hover/focus of "Explore studio" (or #explore hash).
    let explorePromise = null;
    const loadExplore = () => {
      if (!explorePromise) {
        explorePromise = import('./explore.js').then((m) =>
          m.createExploreController({ creature: sc, audio: snd, grainUrl: opts.grain }),
        );
      }
      return explorePromise;
    };
    const exploreBtn = document.querySelector('[data-about]');
    exploreBtn?.addEventListener('pointerenter', loadExplore, { once: true });
    exploreBtn?.addEventListener('focusin', loadExplore, { once: true });
    document.addEventListener('click', (e) => {
      const btn = e.target.closest?.('[data-about]');
      if (!btn) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      loadExplore().then((ctrl) => ctrl.enter(btn));
    }, true);
    if (location.hash === '#explore') {
      loadExplore().then((ctrl) => ctrl.enter(null, { pushHash: false }));
    }
    // The equaliser is always in the bar: with music it plays the spectrum;
    // without, it lies flat ("pressed" = off) and a press starts the music.
    eq.hidden = false;
    equaliser(eq, snd.musicAnalyser, opts.grain, () => snd.muted || !snd.musicOn);
    const label = (off) => {
      const en = document.documentElement.lang === 'en';
      eq.setAttribute('aria-pressed', String(off));
      eq.setAttribute('aria-label', off ? (en ? 'Unmute sound' : 'Увімкнути звук') : (en ? 'Mute sound' : 'Вимкнути звук'));
    };
    label(!withMusic);
    const unlock = () => {
      if (!snd) return;
      snd.unlock?.();
      if (!snd.musicOn && !snd.muted) {
        snd.startMusic();
        label(false);
      }
      if (snd.ctx.state === 'running' && (!snd.musicOn || !snd.musicPaused)) {
        document.removeEventListener('pointerdown', unlock, true);
        document.removeEventListener('keydown', unlock, true);
      }
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
    eq.addEventListener('click', () => {
      if (!snd.musicOn) {
        snd.startMusic();
        if (snd.muted) snd.toggle();
        label(false);
        return;
      }
      label(snd.toggle());
    });
  }
}
