/* Gallery page: scrolling columns (alternate up/down), preview, like, share, download.
   The photos are already in the HTML (good for search engines and no-JS visitors);
   this script only lays them out in columns and adds the interactions. */
(() => {
  'use strict';
  const stage = document.getElementById('gStage');
  if (!stage) return;

  const main = document.getElementById('main');
  const box = document.getElementById('gLightbox');
  const boxImg = document.getElementById('gLightboxImg');
  const boxCount = document.getElementById('gCount');
  const boxCaption = document.getElementById('gCaption');
  const boxActions = document.getElementById('gLightboxActions');
  const motionBtn = document.getElementById('gMotion');
  const toastEl = document.getElementById('gToast');

  const tiles = [...stage.querySelectorAll(':scope > .g-tile')];
  const photos = tiles.map(tile => ({
    id: tile.dataset.id,
    full: tile.dataset.full,
    big: tile.dataset.big,
    name: tile.dataset.name,
    caption: tile.dataset.caption || '',
    alt: tile.querySelector('img')?.alt || ''
  }));
  const byId = new Map(photos.map((photo, index) => [photo.id, index]));

  stage.classList.add('has-js');

  /* ---------- likes (kept on this device) ---------- */
  const LIKE_KEY = 'aic.gallery.likes';
  let likes = new Set();
  try {
    const stored = JSON.parse(localStorage.getItem(LIKE_KEY));
    if (Array.isArray(stored)) likes = new Set(stored);
  } catch { /* storage unavailable */ }

  function syncLikes() {
    main.querySelectorAll('.g-like').forEach(button => {
      const id = button.closest('[data-id]')?.dataset.id;
      button.setAttribute('aria-pressed', String(likes.has(id)));
    });
  }

  function toggleLike(id, button) {
    if (likes.has(id)) likes.delete(id); else likes.add(id);
    try { localStorage.setItem(LIKE_KEY, JSON.stringify([...likes])); } catch { /* ignore */ }
    syncLikes();
    if (button) {
      button.classList.remove('is-pop');
      void button.offsetWidth;
      button.classList.add('is-pop');
    }
  }

  /* ---------- toast ---------- */
  let toastTimer;
  function toast(message) {
    if (!toastEl) return;
    // A modal <dialog> sits above everything, so the toast must live inside it while it is open.
    (box && box.open ? box : main).appendChild(toastEl);
    toastEl.textContent = message;
    toastEl.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-visible'), 2600);
  }

  /* ---------- share + download ---------- */
  async function share(id) {
    const photo = photos[byId.get(id)];
    const url = `${location.origin}${location.pathname}#photo-${id}`;
    const data = {
      title: 'Moments Captured — AIC Egerton Chapel',
      text: photo.caption || 'A moment captured at AIC Egerton Chapel',
      url
    };
    if (navigator.share) {
      try { await navigator.share(data); return; } catch (error) { if (error.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      window.prompt('Copy this link', url);
    }
  }

  async function download(id) {
    const photo = photos[byId.get(id)];
    toast('Preparing download…');
    try {
      const response = await fetch(photo.full, {mode: 'cors'});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = photo.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 4000);
      toast('Download started');
    } catch {
      window.open(photo.full, '_blank', 'noopener');
    }
  }

  /* ---------- preview (lightbox) ---------- */
  let current = 0;
  let lastFocus = null;

  function openAt(index) {
    const total = photos.length;
    current = ((index % total) + total) % total;
    const photo = photos[current];
    boxImg.classList.add('is-loading');
    boxImg.onload = () => boxImg.classList.remove('is-loading');
    boxImg.src = photo.big;
    boxImg.alt = photo.alt;
    boxCaption.textContent = photo.caption;
    boxCount.textContent = `${current + 1} / ${total}`;
    boxActions.dataset.id = photo.id;
    syncLikes();
    if (!box.open) {
      lastFocus = document.activeElement;
      if (typeof box.showModal === 'function') box.showModal(); else box.setAttribute('open', '');
      box.querySelector('[data-act="close"]')?.focus();
    }
    history.replaceState(null, '', `#photo-${photo.id}`);
    if (total > 1) {
      [current + 1, current - 1].forEach(n => { new Image().src = photos[(n + total) % total].big; });
    }
  }

  const step = delta => openAt(current + delta);

  function closeBox() {
    if (!box.open) return;
    if (typeof box.close === 'function') box.close(); else box.removeAttribute('open');
  }

  if (box) {
    box.addEventListener('close', () => {
      history.replaceState(null, '', location.pathname + location.search);
      boxImg.removeAttribute('src');
      if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    });
    box.addEventListener('keydown', event => {
      if (event.key === 'ArrowRight') step(1);
      else if (event.key === 'ArrowLeft') step(-1);
    });
    let touchX = null;
    box.addEventListener('touchstart', event => { touchX = event.changedTouches[0].clientX; }, {passive: true});
    box.addEventListener('touchend', event => {
      if (touchX === null) return;
      const dx = event.changedTouches[0].clientX - touchX;
      touchX = null;
      if (Math.abs(dx) > 60) step(dx < 0 ? 1 : -1);
    }, {passive: true});
  }

  /* ---------- click handling (one listener covers tiles, clones and the lightbox) ---------- */
  main.addEventListener('click', event => {
    const button = event.target.closest('button[data-act]');
    if (button) {
      const act = button.dataset.act;
      if (act === 'close') return closeBox();
      if (act === 'prev') return step(-1);
      if (act === 'next') return step(1);
      const id = button.closest('[data-id]')?.dataset.id;
      if (!id || !byId.has(id)) return;
      if (act === 'like') toggleLike(id, button);
      else if (act === 'share') share(id);
      else if (act === 'download') download(id);
      else if (act === 'preview') openAt(byId.get(id));
      return;
    }
    const image = event.target.closest('.g-tile img');
    if (image) {
      const id = image.closest('.g-tile').dataset.id;
      if (byId.has(id)) openAt(byId.get(id));
    } else if (box && event.target === box) {
      closeBox();
    }
  });

  /* ---------- columns: even columns scroll up, odd columns scroll down ---------- */
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let wantMotion = !reduceMotion.matches;
  let animated = false;
  let currentCols = 0;

  const columnCount = () => {
    const width = window.innerWidth;
    return width >= 1400 ? 5 : width >= 1000 ? 4 : width >= 700 ? 3 : 2;
  };

  function layout() {
    const cols = columnCount();
    const animate = wantMotion && photos.length >= cols * 3;
    const lists = Array.from({length: cols}, () => []);
    tiles.forEach((tile, index) => lists[index % cols].push(tile));

    const fragment = document.createDocumentFragment();
    lists.forEach((list, c) => {
      const col = document.createElement('div');
      col.className = `g-col ${c % 2 === 0 ? 'g-col--up' : 'g-col--down'}`;
      const track = document.createElement('div');
      track.className = 'g-track';
      list.forEach(tile => track.appendChild(tile));
      if (animate) {
        // A second copy makes the loop seamless (the track moves by exactly 50%).
        list.forEach(tile => {
          const clone = tile.cloneNode(true);
          clone.classList.add('is-clone');
          clone.setAttribute('aria-hidden', 'true');
          clone.querySelectorAll('button').forEach(el => { el.tabIndex = -1; });
          clone.querySelectorAll('img').forEach(img => { img.loading = 'lazy'; });
          track.appendChild(clone);
        });
        const duration = Math.max(40, list.length * 10 + (c % 3) * 6);
        track.style.setProperty('--g-dur', `${duration}s`);
        track.style.animationDelay = `-${(duration * ((c * 0.37) % 1)).toFixed(1)}s`;
      }
      col.appendChild(track);
      fragment.appendChild(col);
    });

    stage.style.setProperty('--g-cols', String(cols));
    stage.classList.add('is-columns');
    stage.classList.toggle('is-animated', animate);
    stage.replaceChildren(fragment);
    animated = animate;
    currentCols = cols;
    syncLikes();
    updateMotionButton();
  }

  function updateMotionButton() {
    if (!motionBtn) return;
    motionBtn.hidden = photos.length < columnCount() * 3;
    motionBtn.setAttribute('aria-label', wantMotion ? 'Pause scrolling photos' : 'Resume scrolling photos');
    motionBtn.querySelector('use')?.setAttribute('href', wantMotion ? '#i-pause' : '#i-play');
  }

  motionBtn?.addEventListener('click', () => {
    wantMotion = !wantMotion;
    layout();
    toast(wantMotion ? 'Scrolling resumed' : 'Scrolling paused');
  });
  reduceMotion.addEventListener('change', event => { wantMotion = !event.matches; layout(); });

  // Keyboard users cannot reach photos that are sliding past, so tabbing in switches to the still layout.
  let usingKeyboard = false;
  document.addEventListener('keydown', event => { if (event.key === 'Tab') usingKeyboard = true; }, true);
  document.addEventListener('pointerdown', () => { usingKeyboard = false; }, true);
  stage.addEventListener('focusin', event => {
    if (!usingKeyboard || !animated) return;
    const focused = event.target;
    wantMotion = false;
    layout();
    if (focused.isConnected) focused.focus();
    toast('Scrolling paused so you can browse with the keyboard');
  });

  // Save battery: stop animating while the gallery is off screen.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      stage.classList.toggle('is-offscreen', !entry.isIntersecting);
    }, {rootMargin: '120px'}).observe(stage);
  }

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (columnCount() !== currentCols) layout(); }, 200);
  });

  /* ---------- deep links: /gallery.html#photo-<id> ---------- */
  function openFromHash() {
    const match = location.hash.match(/^#photo-([\w-]+)$/);
    if (match && byId.has(match[1])) openAt(byId.get(match[1]));
  }
  window.addEventListener('hashchange', () => {
    if (/^#photo-/.test(location.hash)) openFromHash(); else closeBox();
  });

  layout();
  openFromHash();
})();