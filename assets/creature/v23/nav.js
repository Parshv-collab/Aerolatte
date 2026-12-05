// The pages of sponge.com.ua in one screen (owner, 29.10.2026), after
// overworldaudio.com: every page has its own address and is a real page on
// the server (tools/site.sh renders all eighty), but once inside, moving
// between them never reloads — the address, the title and the panel change,
// the scene lives on.
//
// The panel comes in from the right; the page inside comes up line by line.
// The creature: the first section opened sends it off to the left; the third
// brings it back from the left, mirrored; home brings it back from the right.
//
// Two languages (owner, 29.10.2026): Ukrainian at /…, English at /en/…. The
// switch UA / EN changes the language in place too: the interface strings
// (data-t text, data-ta aria-label, data-p paths, data-h links) and the page
// in the panel; the creature and the sound stay where they are.
//
//   import { pages } from './nav.js';
//   const nav = pages({ scene, data: '/assets/creature/vN/pages-' });   // + 'uk.json' / 'en.json'
//   nav.start();   // after the gate: open the page the visitor came to

export function pages(opts) {
  const html = document.documentElement;
  const panel = document.getElementById('panel');
  const scroller = document.getElementById('panel-scroll');
  const inner = document.getElementById('panel-inner');
  const metaDesc = document.querySelector('meta[name="description"]');
  const canon = document.querySelector('link[rel="canonical"]');
  const ogUrl = document.querySelector('meta[property="og:url"]');
  const ogTitle = document.querySelector('meta[property="og:title"]');
  const ogDesc = document.querySelector('meta[property="og:description"]');
  const ogLoc = document.querySelector('meta[property="og:locale"]');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const data = {};
  let opens = 0, busy = Promise.resolve(), lenis = null;

  const BASE = (location.pathname === '/Aerolatte' || location.pathname.startsWith('/Aerolatte/')) ? '/Aerolatte' : '';
  const norm = (p) => {
    p = (p.endsWith('/') ? p : p + '/').replace(/\/+/g, '/');
    if (BASE && p.startsWith(BASE + '/')) p = p.slice(BASE.length);
    return p || '/';
  };
  const langOf = (p) => (p === '/en/' || p.startsWith('/en/') ? 'en' : 'uk');
  const prefix = (lg) => (lg === 'en' ? '/en' : '');
  const bare = (p) => (langOf(p) === 'en' ? p.slice(3) : p);
  let lang = langOf(norm(location.pathname));
  const load = (lg) => data[lg] || (data[lg] = fetch(opts.data + lg + '.json').then((r) => r.json()));

  // Smooth scroll inside the panel (house rule: scrolling is always smooth).
  if (window.Lenis && !reduce) {
    // Softer than the default: a longer glide (owner, 29.10.2026).
    lenis = new window.Lenis({ wrapper: scroller, content: inner, lerp: 0.055, wheelMultiplier: 0.85, smoothWheel: true });
    (function raf(t) { lenis.raf(t); requestAnimationFrame(raf); })(0);
  }

  function setHead(p, path) {
    document.title = p.title;
    metaDesc?.setAttribute('content', p.desc);
    ogTitle?.setAttribute('content', p.title);
    ogDesc?.setAttribute('content', p.desc);
    const url = 'https://sponge.com.ua' + path;
    canon?.setAttribute('href', url);
    ogUrl?.setAttribute('content', url);
  }

  // The switch always points at this page in the other language.
  function langLinks(path) {
    const b = bare(path);
    for (const a of document.querySelectorAll('.langs a[data-lang]')) {
      const lg = a.dataset.lang;
      a.setAttribute('href', prefix(lg) + b);
      if (lg === lang) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    }
  }

  function mark(path) {
    const b = bare(path);
    for (const a of document.querySelectorAll('.top-nav a[data-nav], .menu a[data-nav]')) {
      const p = a.dataset.p || a.getAttribute('href');
      const on = p !== '/' && b.startsWith(p);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    langLinks(path);
  }

  // The interface in the other language: every string the template took from UI.
  function applyUi(ui, lg) {
    html.lang = lg;
    ogLoc?.setAttribute('content', lg === 'en' ? 'en_US' : 'uk_UA');
    for (const el of document.querySelectorAll('[data-t]')) {
      const t = ui[el.dataset.t];
      if (t == null) continue;
      const twin = el.querySelector('.bl-text');
      if (twin) for (const s of twin.children) s.textContent = t; else el.textContent = t;
    }
    for (const el of document.querySelectorAll('[data-ta]')) {
      const t = ui[el.dataset.ta];
      if (t != null) el.setAttribute('aria-label', t);
    }
    for (const el of document.querySelectorAll('a[data-p]')) el.setAttribute('href', BASE + prefix(lg) + el.dataset.p);
    for (const el of document.querySelectorAll('a[data-h]')) el.setAttribute('href', ui[el.dataset.h]);
    const eq = document.getElementById('eq');
    if (eq) eq.setAttribute('aria-label', eq.getAttribute('aria-pressed') === 'true' ? ui.unmute : ui.mute);
  }

  // The page inside the panel comes up child by child.
  function cascade(article) {
    [...article.children].forEach((el, i) => el.style.setProperty('--i', String(Math.min(i, 9))));
    requestAnimationFrame(() => requestAnimationFrame(() => article.classList.add('is-in')));
  }

  const orderMark = () => html.classList.toggle('on-order', !!inner.querySelector('form.pf'));

  async function swap(htmlText) {
    const old = inner.querySelector('.pg');
    if (old && html.classList.contains('panel-open') && !reduce) {
      old.classList.remove('is-in');
      old.classList.add('is-out');
      await new Promise((r) => setTimeout(r, 320));
    }
    inner.innerHTML = htmlText;
    if (lenis) lenis.scrollTo(0, { immediate: true }); else scroller.scrollTop = 0;
    const art = inner.querySelector('.pg');
    if (art) cascade(art);
    orderMark();
  }

  // Count a section opened and move the creature accordingly.
  function counted() {
    opens += 1;
    if (opens === 1) opts.scene?.leave();
    if (opens === 3) opts.scene?.returnMirrored();
  }

  async function go(path, { push = true, about = false } = {}) {
    path = norm(path);
    const lg = langOf(path);
    const d = await load(lg);
    const p = d.pages[path];
    if (!p) { location.href = path; return; }
    // A language switch is not a step through the site: the creature stays.
    const switching = lg !== lang;
    if (switching) { lang = lg; applyUi(d.ui, lg); }
    const isHome = bare(path) === '/';
    if (isHome && !about && !(switching && html.classList.contains('panel-open'))) {
      // Home: the panel goes back out to the right, the creature comes home.
      if (switching) inner.innerHTML = p.html;
      else {
        html.classList.remove('panel-open', 'on-order');
        panel.setAttribute('aria-hidden', 'true');
        opens = 0;
        opts.scene?.home();
      }
      setHead(p, path);
      mark(path);
      if (push && location.pathname !== BASE + path) history.pushState({ path }, '', BASE + path);
      return;
    }
    const wasOpen = html.classList.contains('panel-open');
    await swap(p.html);
    if (!wasOpen) {
      html.classList.add('panel-open');
      panel.removeAttribute('aria-hidden');
    }
    if (!switching) counted();
    setHead(p, path);
    mark(path);
    if (push && location.pathname !== BASE + path) history.pushState({ path }, '', BASE + path);
    inner.querySelector('.pg-h1')?.focus({ preventScroll: true });
  }

  // Every internal link marked data-nav goes through here, as do the menu and
  // the language switch.
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-nav], a[data-lang], [data-about]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    closeMenu();
    if (a.dataset.lang) { try { localStorage.setItem('sponge-lang', a.dataset.lang); } catch {} }
    if (a.hasAttribute('data-about')) { busy = busy.then(() => go(prefix(lang) + '/', { about: true, push: false })); return; }
    const path = new URL(a.href, location.href).pathname;
    busy = busy.then(() => go(path));
  });
  addEventListener('popstate', () => { busy = busy.then(() => go(location.pathname, { push: false })); });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && html.classList.contains('panel-open')) busy = busy.then(() => go(prefix(lang) + '/'));
  });

  // The order form on the contact page: the spng.space form in function (owner,
  // 29.10.2026). It posts to the Sponge client cabinet (my.spng.space), which
  // files the client, the order and the Passport account with the password
  // given here, in one go. A signed time stamp is taken when the visitor starts
  // filling it in (a send within three seconds of it reads as a robot).
  const stamps = new WeakMap();
  const stampFor = (f) => {
    if (!stamps.has(f)) stamps.set(f, fetch(f.action + '/stamp', { credentials: 'omit' }).then((r) => r.json()).then((j) => j.stamp || '').catch(() => ''));
    return stamps.get(f);
  };
  document.addEventListener('focusin', (e) => { const f = e.target.closest?.('form.pf'); if (f) stampFor(f); });

  // A family of services opens its list (one at a time); ticks stay when another opens.
  document.addEventListener('click', (e) => {
    const fam = e.target.closest('.pf-fam');
    if (fam) {
      const f = fam.closest('form'), was = fam.getAttribute('aria-expanded') === 'true';
      for (const o of f.querySelectorAll('.pf-fam')) {
        o.setAttribute('aria-expanded', 'false');
        document.getElementById(o.getAttribute('aria-controls')).hidden = true;
      }
      if (!was) { fam.setAttribute('aria-expanded', 'true'); document.getElementById(fam.getAttribute('aria-controls')).hidden = false; }
      return;
    }
    const eye = e.target.closest('.pf-eye');
    if (eye) {
      const pw = eye.parentElement.querySelector('input');
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      eye.setAttribute('aria-pressed', String(show));
      pw.focus();
    }
  });
  // Budget is optional: a second tap on the chosen one clears it.
  document.addEventListener('pointerdown', (e) => {
    const r = e.target.closest('.pf-tab')?.querySelector('input');
    if (r) r.dataset.was = r.checked ? '1' : '';
  });
  document.addEventListener('change', (e) => {
    const box = e.target.closest?.('.pf-svc');
    if (box) {
      const n = box.querySelectorAll('input:checked').length;
      const c = box.closest('form').querySelector(`.pf-fam[aria-controls="${box.id}"] .pf-count`);
      if (c) c.textContent = n ? String(n) : '';
    }
  });
  document.addEventListener('click', (e) => {
    const r = e.target.closest?.('.pf-tab input');
    if (r && r.dataset.was) { r.checked = false; r.dataset.was = ''; }
  });
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.matches?.('.pf textarea')) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }
    const fld = t.closest?.('.pf-field');
    if (fld?.classList.contains('is-bad')) { fld.classList.remove('is-bad'); fld.querySelector('.pf-err').textContent = ''; }
  });

  const setErr = (f, name, text) => {
    const fld = f.querySelector('.pf-f-' + name);
    if (!fld) return;
    fld.classList.toggle('is-bad', !!text);
    fld.querySelector('.pf-err').textContent = text || '';
    const el = fld.querySelector('input');
    el.setAttribute('aria-invalid', text ? 'true' : 'false');
    el.setAttribute('aria-describedby', 'pf-' + name + '-err');
  };
  const showErrors = (f, ui, bad) => {
    for (const n of ['name', 'email', 'password']) setErr(f, n, bad[n] ? ui['err_' + bad[n]] : '');
    const first = ['name', 'email', 'password'].find((n) => bad[n]);
    if (first) f.elements[first].focus();
  };
  const esc = (t) => { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; };

  function finish(f, ui, d, email) {
    const wrap = f.closest('.of'), done = wrap.querySelector('.pf-done');
    const state = d.state || 'verify';
    done.querySelector('.pf-done-h').textContent = ui.sent_title.replace('{no}', d.no || '');
    const p = done.querySelector('.pf-done-p');
    if (state === 'verify') p.innerHTML = esc(ui.sent_verify).replace('{email}', '<b>' + esc(email) + '</b>');
    else p.textContent = state === 'existing' ? ui.sent_existing : state === 'member' ? ui.sent_member : ui.sent_later;
    const go = done.querySelector('.pf-go');
    if (d.login) go.href = d.login;
    go.hidden = state === 'later';
    f.hidden = true;
    wrap.querySelector('.pf-lede').hidden = true;
    done.hidden = false;
    requestAnimationFrame(() => { done.classList.add('is-in'); done.focus({ preventScroll: true }); });
    try { window.umami?.track('order-sent', { state }); } catch {}
  }

  document.addEventListener('submit', async (e) => {
    const f = e.target.closest('form.pf');
    if (!f) return;
    e.preventDefault();
    const ui = (await load(lang)).ui;
    const alertBox = f.querySelector('.pf-alert'), btn = f.querySelector('button[type=submit]');
    alertBox.textContent = '';
    const v = (n) => (f.elements[n].value || '').trim();
    const bad = {};
    if (!v('name')) bad.name = 'required';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email'))) bad.email = v('email') ? 'email' : 'required';
    if ((f.elements.password.value || '').length < 8) bad.password = 'password';
    showErrors(f, ui, bad);
    if (Object.keys(bad).length) return;
    btn.disabled = true;
    const label = btn.querySelectorAll('.bl-text>span');
    const was = label[0].textContent;
    for (const s of label) s.textContent = ui.f_sending;
    const send = async (again) => {
      const body = new FormData(f);
      body.set('stamp', await stampFor(f));
      body.set('lang', lang);
      const r = await fetch(f.action, { method: 'POST', body, credentials: 'omit' });
      const j = await r.json().catch(() => ({}));
      // The signed time did not arrive or went stale: a fresh one, three seconds, once more.
      if (r.status === 400 && j.error === 'stamp' && !again) {
        stamps.delete(f);
        await stampFor(f);
        await new Promise((res) => setTimeout(res, 3200));
        return send(true);
      }
      return [r.status, j];
    };
    try {
      const [st, j] = await send(false);
      if (j.ok) { finish(f, ui, j, v('email')); return; }
      if (st === 422 && j.errors) showErrors(f, ui, j.errors);
      else alertBox.textContent = st === 429 ? ui.err_rate : ui.err_network;
    } catch { alertBox.textContent = ui.err_network; }
    finally {
      btn.disabled = false;
      for (const s of label) s.textContent = was;
    }
  });

  // The phone menu.
  const burger = document.querySelector('.top-burger');
  const menu = document.getElementById('menu');
  function closeMenu() {
    if (!menu) return;
    html.classList.remove('menu-open');
    burger?.setAttribute('aria-expanded', 'false');
  }
  burger?.addEventListener('click', () => {
    const open = !html.classList.contains('menu-open');
    html.classList.toggle('menu-open', open);
    burger.setAttribute('aria-expanded', String(open));
  });

  return {
    // After the gate: a deep link opens its page at once (the creature does
    // not enter); the home page lets the creature in.
    start() {
      const path = norm(location.pathname);
      mark(path);
      load(lang);
      load(lang === 'en' ? 'uk' : 'en');
      if (bare(path) !== '/') {
        const art = inner.querySelector('.pg');
        html.classList.add('panel-open');
        panel.removeAttribute('aria-hidden');
        if (art) cascade(art);
        orderMark();
        opens = 1;
        opts.scene?.skipEntrance();
        return false;
      }
      return true;
    },
  };
}
