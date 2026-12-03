/* News notifier: replaces the always-on announcement overlay.
   - Shows a small count on the "News" nav link while there are updates the visitor has not opened yet.
   - Shows ONE small toast per new batch (never again for the same items).
   Data: /news-alerts.json, written by scripts/build-news.mjs. */
(() => {
  'use strict';
  const SEEN_KEY = 'aic.news.seen';
  const TOAST_KEY = 'aic.news.toasted';
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const onListing = path === '/news.html' || path === '/news';
  const onNews = onListing || path.startsWith('/news/');
  const KIND = {post: 'New post', announcement: 'Announcement', event: 'Upcoming event'};

  const load = key => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return Array.isArray(value) ? value : null;
    } catch { return null; }
  };
  const save = (key, list) => {
    try { localStorage.setItem(key, JSON.stringify([...new Set(list)].slice(-300))); } catch { /* private mode */ }
  };
  const ageInDays = date => (Date.now() - Date.parse(`${date}T12:00:00Z`)) / 864e5;

  function pending(items) {
    const seen = load(SEEN_KEY);
    return items.filter(item => {
      if (seen && seen.includes(item.key)) return false;
      if (item.severity === 'urgent') return true;
      // First-time visitors only get recent items; returning visitors get anything from the last 60 days.
      return ageInDays(item.date) <= (seen ? 60 : 14);
    });
  }

  function addStyles() {
    if (document.querySelector('link[data-news-notifier]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/assets/css/news-notifier.css';
    link.dataset.newsNotifier = '';
    document.head.appendChild(link);
  }

  function showCount(count) {
    const link = document.querySelector('nav a[href="/news.html"]');
    if (!link || link.querySelector('.news-dot')) return;
    link.classList.add('has-news-dot');
    const dot = document.createElement('span');
    dot.className = 'news-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.textContent = count > 9 ? '9+' : String(count);
    const label = document.createElement('span');
    label.className = 'news-sr';
    label.textContent = ` (${count} new)`;
    link.append(dot, label);
  }

  function pick(list) {
    return list.find(i => i.severity === 'urgent') || list.find(i => i.kind === 'post')
      || list.find(i => i.kind === 'announcement') || list[0];
  }

  function showToast(list) {
    const primary = pick(list);
    const toast = document.createElement('aside');
    toast.className = `news-toast${primary.severity === 'urgent' ? ' news-toast--urgent' : ''}`;
    toast.setAttribute('role', 'status');
    const text = document.createElement('div');
    text.className = 'news-toast__text';
    const label = document.createElement('strong');
    label.textContent = list.length > 1 ? `${list.length} new updates` : (KIND[primary.kind] || 'New update');
    const title = document.createElement('span');
    title.textContent = primary.title;
    text.append(label, title);
    const go = document.createElement('a');
    go.className = 'news-toast__link';
    go.textContent = 'Read';
    go.href = list.length === 1 ? primary.url : '/news.html';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'news-toast__close';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    toast.append(text, go, close);
    document.body.appendChild(toast);
    const dismiss = () => toast.remove();
    close.addEventListener('click', dismiss);
    if (primary.severity !== 'urgent') setTimeout(dismiss, 12000);
  }

  fetch('/news-alerts.json', {headers: {Accept: 'application/json'}})
    .then(response => (response.ok ? response.json() : null))
    .then(data => {
      const items = Array.isArray(data?.items) ? data.items.filter(i => i && i.key && i.title) : [];
      if (!items.length) return;
      if (onListing) {
        save(SEEN_KEY, [...(load(SEEN_KEY) || []), ...items.map(i => i.key)]);
        return;
      }
      const unseen = pending(items);
      if (!unseen.length) return;
      addStyles();
      showCount(unseen.length);
      if (onNews) return;
      const toasted = load(TOAST_KEY) || [];
      const fresh = unseen.filter(i => !toasted.includes(i.key));
      if (fresh.length) {
        showToast(fresh);
        save(TOAST_KEY, [...toasted, ...fresh.map(i => i.key)]);
      }
    })
    .catch(() => { /* the notifier is optional; never break a page */ });
})();