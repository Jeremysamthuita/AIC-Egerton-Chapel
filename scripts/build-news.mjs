/**
 * News & Updates generator for AIC Egerton Chapel.
 *
 * Reads published `newsPost` entries from Contentful and writes:
 *   news.html              the listing page
 *   news/<slug>.html       one crawlable page per post
 *   news-index.json        slug/date list (the sitemap function reads this)
 *   news-alerts.json       what's new (read by assets/js/news-notifier.js on every page)
 *   news-feed.xml          RSS feed
 *
 * It is self-contained on purpose: it does not touch content-snapshot.json,
 * normalize.js or any existing card, and it never fails the Netlify build.
 * Run it AFTER prerender-content.mjs.
 */
import {createHash} from 'node:crypto';
import {mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as prerender from './prerender-content.mjs';

const {escapeHtml, safeHttpsUrl} = prerender;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const newsDir = path.join(root, 'news');
const snapshotPath = path.join(root, 'content-snapshot.json');

const ORIGIN = (process.env.SITE_ORIGIN || 'https://aicegertonchapel.org').replace(/\/+$/, '');
const CONTENT_TYPE = process.env.NEWS_CONTENT_TYPE || 'newsPost';
const SITE_NAME = 'AIC Egerton Chapel';
const DEFAULT_IMAGE = `${ORIGIN}/theme.png`;
const CATEGORY_ORDER = ['Announcement', 'News', 'Event Recap', 'Publication', 'Devotional', 'Blog'];
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// ---------- configuration (same fallbacks as build-content-snapshot.mjs) ----------
const env = process.env;
const siteConfigText = await readFile(path.join(root, 'site-config.js'), 'utf8').catch(() => '');
const fromSiteConfig = key => siteConfigText.match(new RegExp(`${key}\\s*:\\s*["']([^"']+)["']`))?.[1];
const config = {
  spaceId: env.CONTENTFUL_SPACE_ID || fromSiteConfig('spaceId'),
  environment: env.CONTENTFUL_ENV || env.CONTENTFUL_ENVIRONMENT || fromSiteConfig('environment') || 'Church-Website',
  deliveryToken: env.CONTENTFUL_DELIVERY_TOKEN || fromSiteConfig('deliveryToken')
};

// ---------- small helpers ----------
const xml = value => String(value ?? '').replace(/[<>&'"]/g, c => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;'
}[c]));
const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
};
const arr = value => Array.isArray(value) ? value : [];
const jsonLd = data => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

function formatDate(day) {
  const date = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-KE', {timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric'});
}

function sized(url, width) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'images.ctfassets.net') return url;
    parsed.searchParams.set('w', String(width));
    parsed.searchParams.set('fm', 'webp');
    parsed.searchParams.set('q', '80');
    return parsed.href;
  } catch {
    return url;
  }
}

function safeLink(value) {
  const href = String(value || '').trim();
  if (/^https:\/\//i.test(href)) return {href: safeHttpsUrl(href), external: !href.startsWith(ORIGIN)};
  if (/^(mailto:|tel:)/i.test(href)) return {href, external: false};
  if (href.startsWith('/') && !href.startsWith('//')) return {href, external: false};
  return {href: '', external: false};
}

function assetInfo(asset) {
  const file = asset?.fields?.file;
  if (!file?.url) return null;
  const url = safeHttpsUrl(file.url.startsWith('//') ? `https:${file.url}` : file.url);
  if (!url) return null;
  return {
    url,
    type: file.contentType || '',
    name: file.fileName || '',
    title: asset.fields.title || '',
    description: asset.fields.description || '',
    width: file.details?.image?.width,
    height: file.details?.image?.height
  };
}

// ---------- Contentful Rich Text -> safe HTML (no dependencies) ----------
function plainText(node) {
  if (!node) return '';
  if (node.nodeType === 'text') return node.value || '';
  return arr(node.content).map(plainText).join(node.nodeType === 'document' || /^(paragraph|heading|list-item|blockquote)/.test(node.nodeType) ? ' ' : '');
}

function renderRichText(node, assets, inList = false) {
  if (!node) return '';
  const children = () => arr(node.content).map(child => renderRichText(child, assets, node.nodeType === 'list-item')).join('');
  switch (node.nodeType) {
    case 'document': return children();
    case 'text': {
      let out = escapeHtml(node.value);
      for (const mark of arr(node.marks)) {
        if (mark.type === 'bold') out = `<strong>${out}</strong>`;
        else if (mark.type === 'italic') out = `<em>${out}</em>`;
        else if (mark.type === 'underline') out = `<u>${out}</u>`;
        else if (mark.type === 'code') out = `<code>${out}</code>`;
      }
      return out;
    }
    case 'paragraph': {
      const inner = children();
      if (!inner.replace(/<[^>]*>|\s|&nbsp;/g, '')) return '';
      return inList ? inner : `<p>${inner}</p>`;
    }
    case 'heading-1': case 'heading-2': return `<h2>${children()}</h2>`;
    case 'heading-3': return `<h3>${children()}</h3>`;
    case 'heading-4': case 'heading-5': case 'heading-6': return `<h4>${children()}</h4>`;
    case 'unordered-list': return `<ul>${children()}</ul>`;
    case 'ordered-list': return `<ol>${children()}</ol>`;
    case 'list-item': return `<li>${children()}</li>`;
    case 'blockquote': return `<blockquote>${children()}</blockquote>`;
    case 'hr': return '<hr>';
    case 'hyperlink': {
      const {href, external} = safeLink(node.data?.uri);
      return href
        ? `<a href="${escapeHtml(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${children()}</a>`
        : children();
    }
    case 'asset-hyperlink': {
      const asset = assetInfo(assets.get(node.data?.target?.sys?.id));
      return asset ? `<a href="${escapeHtml(asset.url)}" target="_blank" rel="noopener noreferrer">${children()}</a>` : children();
    }
    case 'embedded-asset-block': {
      const asset = assetInfo(assets.get(node.data?.target?.sys?.id));
      if (!asset) return '';
      if (asset.type.startsWith('image/')) {
        const alt = escapeHtml(asset.description || asset.title);
        const size = asset.width && asset.height ? ` width="${asset.width}" height="${asset.height}"` : '';
        const caption = asset.description ? `<figcaption>${escapeHtml(asset.description)}</figcaption>` : '';
        return `<figure><img src="${escapeHtml(sized(asset.url, 1200))}" alt="${alt}"${size} loading="lazy" decoding="async">${caption}</figure>`;
      }
      return `<p><a href="${escapeHtml(asset.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(asset.title || asset.name || 'Download')}</a></p>`;
    }
    default: return children();
  }
}

// ---------- Contentful fetch ----------
async function fetchPosts() {
  const {spaceId, environment, deliveryToken} = config;
  const entries = [];
  const assets = new Map();
  let skip = 0;
  let total = Infinity;
  while (skip < total) {
    const params = new URLSearchParams({
      access_token: deliveryToken,
      content_type: CONTENT_TYPE,
      include: '2',
      limit: '100',
      skip: String(skip),
      order: '-fields.publishDate'
    });
    const url = `https://cdn.contentful.com/spaces/${encodeURIComponent(spaceId)}/environments/${encodeURIComponent(environment)}/entries?${params}`;
    const response = await fetch(url, {signal: AbortSignal.timeout(10000)});
    if (response.status === 400) {
      const text = await response.text();
      // The model has not been created yet: publish an empty (but valid) news page.
      if (/unknownContentType/i.test(text)) return {entries: [], assets, missingType: true};
      throw new Error(`Contentful returned HTTP 400: ${text.slice(0, 160)}`);
    }
    if (!response.ok) throw new Error(`Contentful returned HTTP ${response.status}.`);
    const page = await response.json();
    if (!Array.isArray(page.items)) throw new Error('Contentful returned invalid news data.');
    entries.push(...page.items);
    for (const asset of page.includes?.Asset || []) assets.set(asset.sys.id, asset);
    total = Number(page.total) || entries.length;
    skip += page.items.length;
    if (!page.items.length) break;
  }
  return {entries, assets, missingType: false};
}

function normalizePost(entry, assets) {
  const f = entry.fields || {};
  const slug = String(f.slug || '').trim();
  const day = String(f.publishDate || '').slice(0, 10);
  if (!f.title || !SLUG_PATTERN.test(slug) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    console.warn(`[news] Skipping entry ${entry.sys?.id}: needs a title, a lowercase-hyphen slug and a publish date.`);
    return null;
  }
  const coverAsset = assetInfo(assets.get(f.coverImage?.sys?.id));
  const attachment = assetInfo(assets.get(f.attachment?.sys?.id));
  const bodyText = plainText(f.body).replace(/\s+/g, ' ').trim();
  return {
    id: entry.sys.id,
    slug,
    title: String(f.title).trim(),
    category: String(f.category || 'News').trim(),
    excerpt: clip(f.excerpt || bodyText, 240),
    body: f.body,
    author: String(f.author || '').trim(),
    day,
    updated: String(entry.sys.updatedAt || '').slice(0, 10) || day,
    featured: f.featured === true,
    cover: coverAsset && coverAsset.type.startsWith('image/')
      ? {...coverAsset, alt: String(f.coverImageAlt || coverAsset.description || f.title).trim()}
      : null,
    attachment: attachment ? {...attachment, label: String(f.attachmentLabel || attachment.title || 'Download attachment').trim()} : null,
    seoTitle: String(f.seoTitle || '').trim(),
    seoDescription: String(f.seoDescription || '').trim(),
    minutes: Math.max(1, Math.round(bodyText.split(' ').filter(Boolean).length / 200))
  };
}

// ---------- shared site chrome ----------
function replaceMarker(html, name, content) {
  const start = `<!--CONTENT:${name}:START-->`;
  const end = `<!--CONTENT:${name}:END-->`;
  const marker = new RegExp(`${start}[\\s\\S]*?${end}`, 'g');
  return marker.test(html) ? html.replace(marker, () => `${start}${content}${end}`) : html;
}

async function loadChrome() {
  const [header, footer] = await Promise.all([
    readFile(path.join(root, 'partials', 'header.html'), 'utf8'),
    readFile(path.join(root, 'partials', 'footer.html'), 'utf8')
  ]);
  const snapshot = await readFile(snapshotPath, 'utf8').then(JSON.parse).catch(() => null);
  let footerHtml = footer.trim();
  if (snapshot) {
    footerHtml = replaceMarker(footerHtml, 'SERVICE_TIMES', prerender.renderServiceTimes(arr(snapshot.service_times)));
    // renderAnnouncements is not exported today; if you export it later this lights up automatically.
    if (typeof prerender.renderAnnouncements === 'function') {
      footerHtml = replaceMarker(footerHtml, 'ANNOUNCEMENTS', prerender.renderAnnouncements(arr(snapshot.announcements)));
    }
  }
  return {
    header: header.trim().replace('<li><a href="/news.html">', '<li><a href="/news.html" class="active" aria-current="page">'),
    footer: footerHtml,
    version: snapshot?.version || '',
    generatedAt: snapshot?.generatedAt || '',
    snapshot
  };
}

function layout({title, description, urlPath, ogType = 'website', image = DEFAULT_IMAGE, data = [], bodyClass = 'news-page', main, headExtra = ''}, chrome) {
  const canonical = `${ORIGIN}${urlPath}`;
  const meta = escapeHtml(clip(description, 160));
  const heading = escapeHtml(title);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${heading}</title>
  <meta name="description" content="${meta}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <meta name="theme-color" content="#7c3aed">
  <link rel="icon" href="/favicon.ico">
  <link rel="apple-touch-icon" href="/logo.jpg">
  <link rel="manifest" href="/manifest.webmanifest">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:type" content="${ogType}">
  <meta property="og:title" content="${heading}">
  <meta property="og:description" content="${meta}">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:image" content="${escapeHtml(image)}">
  <meta name="twitter:card" content="summary_large_image">
${headExtra}  <link rel="alternate" type="application/rss+xml" title="${SITE_NAME} — News &amp; Updates" href="/news-feed.xml">
  <link rel="preload" href="/content-snapshot.json" as="fetch" crossorigin>
  <meta name="content-version" content="${escapeHtml(chrome.version)}">
  <meta name="content-generated-at" content="${escapeHtml(chrome.generatedAt)}">
  <script defer src="/assets/js/content/content-bootstrap.js"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.1.0/css/all.min.css">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/nav-modern.css">
  <link rel="stylesheet" href="/assets/css/news.css">
  <script src="/nav-modern.js" defer></script>
  ${data.map(jsonLd).join('\n  ')}
</head>
<body class="${bodyClass}">
  <!--CHROME:HEADER:START-->
${chrome.header}
<!--CHROME:HEADER:END-->
${main}
  <!--CHROME:FOOTER:START-->
${chrome.footer}
<!--CHROME:FOOTER:END-->
  <script src="/site-config.js"></script>
  <script src="/assets/js/site-chrome.js"></script>
  ${bodyClass === 'news-page' ? '<script src="/assets/js/news.js" defer></script>' : ''}
</body>
</html>
`;
}

// ---------- page builders ----------
const postPath = post => `/news/${post.slug}.html`;

function renderCard(post, index) {
  const href = escapeHtml(postPath(post));
  const eager = index < 2;
  const media = post.cover
    ? `<div class="news-card__media"><img src="${escapeHtml(sized(post.cover.url, 640))}" srcset="${escapeHtml(sized(post.cover.url, 480))} 480w, ${escapeHtml(sized(post.cover.url, 800))} 800w" sizes="(max-width: 700px) 92vw, (max-width: 1100px) 45vw, 380px" alt="" width="640" height="400" loading="${eager ? 'eager' : 'lazy'}" decoding="async"${index === 0 ? ' fetchpriority="high"' : ''}></div>`
    : '<div class="news-card__media news-card__media--empty" aria-hidden="true"><i class="fas fa-newspaper"></i></div>';
  return `<article class="news-card${post.featured ? ' is-featured' : ''}" data-category="${escapeHtml(post.category)}" data-search="${escapeHtml(`${post.title} ${post.excerpt} ${post.category}`.toLowerCase())}">${media}<div class="news-card__body"><p class="news-card__meta"><span class="news-badge">${escapeHtml(post.category)}</span><time datetime="${post.day}">${escapeHtml(formatDate(post.day))}</time></p><h3 class="news-card__title"><a href="${href}">${escapeHtml(post.title)}</a></h3><p class="news-card__excerpt">${escapeHtml(post.excerpt)}</p></div></article>`;
}

// ---------- announcements + upcoming events (read from the existing content snapshot) ----------
const shortHash = value => createHash('sha1').update(String(value)).digest('hex').slice(0, 10);
const stamp = (...values) => {
  for (const value of values) {
    const day = String(value || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  }
  return null;
};

function collectExtras(snapshot, today) {
  const fallbackDay = stamp(snapshot?.generatedAt) || today;
  const announcements = arr(snapshot?.announcements)
    .filter(item => item && item.text)
    .map(item => ({
      key: `ann-${shortHash(item.text)}`,
      text: String(item.text).trim(),
      severity: ['info', 'warning', 'urgent'].includes(item.severity) ? item.severity : 'info',
      linkUrl: safeHttpsUrl(item.linkUrl),
      linkLabel: String(item.linkLabel || 'Learn more').trim(),
      day: stamp(item.updatedAt, item.publishAt, item.createdAt) || fallbackDay
    }));
  const events = arr(snapshot?.events)
    .filter(item => item && item.title && /^\d{4}-\d{2}-\d{2}/.test(String(item.date || '')))
    .map(item => ({
      key: `evt-${shortHash(`${item.title}|${String(item.date).slice(0, 10)}`)}`,
      title: String(item.title).trim(),
      day: String(item.date).slice(0, 10),
      time: String(item.time || '').trim(),
      location: String(item.location || '').trim(),
      description: clip(item.description, 220),
      flyerUrl: safeHttpsUrl(item.flyerUrl),
      flyerAlt: String(item.flyerAlt || '').trim(),
      registrationUrl: safeHttpsUrl(item.registrationUrl),
      added: stamp(item.updatedAt, item.createdAt) || fallbackDay
    }))
    .filter(item => item.day >= today)
    .sort((a, b) => a.day.localeCompare(b.day));
  return {announcements, events};
}

function renderNotice(item) {
  const external = item.linkUrl && !item.linkUrl.startsWith(ORIGIN);
  const link = item.linkUrl
    ? `<a class="news-notice__link" href="${escapeHtml(item.linkUrl)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${escapeHtml(item.linkLabel)}</a>`
    : '';
  return `<article class="news-notice news-notice--${item.severity}"><p>${escapeHtml(item.text)}</p>${link}</article>`;
}

function renderEvent(item) {
  const when = [formatDate(item.day), item.time].filter(Boolean).join(' · ');
  const media = item.flyerUrl
    ? `<a class="news-event__media" href="${escapeHtml(item.flyerUrl)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(sized(item.flyerUrl, 640))}" alt="${escapeHtml(item.flyerAlt || `${item.title} flyer`)}" width="640" height="400" loading="lazy" decoding="async"></a>`
    : '';
  const action = item.registrationUrl
    ? `<a class="news-event__action" href="${escapeHtml(item.registrationUrl)}" target="_blank" rel="noopener noreferrer">Register</a>`
    : `<a class="news-event__action" href="https://wa.me/254799522418?text=${encodeURIComponent(`Hello, please remind me about ${item.title} on ${item.day}${item.time ? ` at ${item.time}` : ''}.`)}" target="_blank" rel="noopener noreferrer">Remind me</a>`;
  return `<article class="news-event">${media}<div class="news-event__body"><p class="news-event__date">${escapeHtml(when)}</p><h3 class="news-event__title">${escapeHtml(item.title)}</h3>${item.location ? `<p class="news-event__meta">${escapeHtml(item.location)}</p>` : ''}${item.description ? `<p class="news-event__desc">${escapeHtml(item.description)}</p>` : ''}${action}</div></article>`;
}

function buildAlerts(posts, extras) {
  const recentPosts = [...posts].sort((a, b) => b.day.localeCompare(a.day)).slice(0, 12);
  return [
    ...extras.announcements.map(item => ({key: item.key, kind: 'announcement', title: clip(item.text, 90), url: '/news.html#announcements', date: item.day, severity: item.severity})),
    ...extras.events.map(item => ({key: item.key, kind: 'event', title: item.title, url: '/news.html#events', date: item.added, severity: 'info'})),
    ...recentPosts.map(item => ({key: `post-${item.id}`, kind: 'post', title: item.title, url: postPath(item), date: item.day, severity: 'info'}))
  ];
}

function buildListing(posts, chrome, extras) {
  const categories = [...new Set(posts.map(post => post.category))]
    .sort((a, b) => (CATEGORY_ORDER.indexOf(a) + 1 || 99) - (CATEGORY_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  const filters = categories.length > 1
    ? `<div class="news-controls" id="newsControls" hidden><div class="news-filters" role="group" aria-label="Filter by category"><button type="button" class="news-chip is-active" data-filter="all" aria-pressed="true">All</button>${categories.map(c => `<button type="button" class="news-chip" data-filter="${escapeHtml(c)}" aria-pressed="false">${escapeHtml(c)}</button>`).join('')}</div><label class="news-search"><span class="sr-only">Search news</span><input type="search" id="newsSearch" placeholder="Search news…" autocomplete="off"></label></div>`
    : '';
  const hasExtras = extras.announcements.length || extras.events.length;
  const notices = extras.announcements.length
    ? `<section class="news-section" id="announcements" aria-labelledby="annHeading"><h2 class="news-section__title" id="annHeading">Announcements</h2><div class="news-notices">${extras.announcements.map(renderNotice).join('')}</div></section>`
    : '';
  const events = extras.events.length
    ? `<section class="news-section" id="events" aria-labelledby="evtHeading"><h2 class="news-section__title" id="evtHeading">Upcoming events</h2><div class="news-events">${extras.events.map(renderEvent).join('')}</div></section>`
    : '';
  const grid = posts.length
    ? `<div class="news-grid" id="newsGrid">${posts.map(renderCard).join('')}</div><p class="news-empty" id="newsNoMatch" hidden>No posts match your search.</p><div class="news-more"><button type="button" class="news-more__btn" id="newsMore" hidden>Show more</button></div>`
    : '';
  const latest = posts.length
    ? `<section class="news-section" id="latest" aria-labelledby="latestHeading"><h2 class="news-section__title" id="latestHeading">Latest updates</h2>${filters}${grid}</section>`
    : hasExtras ? '' : '<p class="news-empty">No news has been published yet. Please check back soon.</p>';
  const main = `<main id="main" class="news-main">
  <header class="news-hero">
    <p class="news-eyebrow">Church news</p>
    <h1>News &amp; Updates</h1>
    <p class="news-lead">Announcements, upcoming events, publications and devotionals from AIC Egerton Chapel.</p>
    <p class="news-hero__links"><a href="/news-feed.xml"><i class="fas fa-rss" aria-hidden="true"></i> RSS feed</a></p>
  </header>
  ${notices}
  ${events}
  ${latest}
</main>`;
  const eventData = extras.events.map(item => ({
    '@context': 'https://schema.org',
    '@type': 'Event',
    name: item.title,
    startDate: item.day,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {'@type': 'Place', name: item.location || SITE_NAME, address: {'@type': 'PostalAddress', addressLocality: 'Njoro', addressCountry: 'KE'}},
    ...(item.description ? {description: item.description} : {}),
    ...(item.flyerUrl ? {image: [item.flyerUrl]} : {}),
    organizer: {'@type': 'Organization', name: SITE_NAME, url: `${ORIGIN}/`}
  }));
  return layout({
    title: 'News & Updates | AIC Egerton Chapel',
    description: 'Announcements, upcoming events, publications and devotionals from AIC Egerton Chapel in Njoro, Kenya.',
    urlPath: '/news.html',
    image: posts.find(p => p.cover)?.cover.url || DEFAULT_IMAGE,
    data: [{
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: 'News & Updates',
      url: `${ORIGIN}/news.html`,
      isPartOf: {'@type': 'WebSite', name: SITE_NAME, url: `${ORIGIN}/`}
    }, ...eventData],
    main
  }, chrome);
}

function buildPost(post, posts, chrome) {
  const url = `${ORIGIN}${postPath(post)}`;
  const body = renderRichText(post.body, post.assets);
  const related = [
    ...posts.filter(p => p.id !== post.id && p.category === post.category),
    ...posts.filter(p => p.id !== post.id && p.category !== post.category)
  ].slice(0, 3);
  const title = post.seoTitle || post.title;
  const description = post.seoDescription || post.excerpt;
  const cover = post.cover
    ? `<figure class="news-cover"><img src="${escapeHtml(sized(post.cover.url, 1200))}" srcset="${escapeHtml(sized(post.cover.url, 800))} 800w, ${escapeHtml(sized(post.cover.url, 1200))} 1200w, ${escapeHtml(sized(post.cover.url, 1600))} 1600w" sizes="(max-width: 900px) 100vw, 860px" alt="${escapeHtml(post.cover.alt)}"${post.cover.width && post.cover.height ? ` width="${post.cover.width}" height="${post.cover.height}"` : ''} fetchpriority="high" decoding="async"></figure>`
    : '';
  const attachment = post.attachment
    ? `<aside class="news-attachment"><i class="fas fa-file-arrow-down" aria-hidden="true"></i><div><strong>${escapeHtml(post.attachment.label)}</strong><a href="${escapeHtml(post.attachment.url)}" target="_blank" rel="noopener noreferrer" download>Download file</a></div></aside>`
    : '';
  const byline = [
    `<time datetime="${post.day}">${escapeHtml(formatDate(post.day))}</time>`,
    post.author ? `By ${escapeHtml(post.author)}` : '',
    `${post.minutes} min read`
  ].filter(Boolean).join(' · ');
  const shareText = encodeURIComponent(`${post.title} — ${url}`);
  const main = `<main id="main" class="news-main">
  <article class="news-article">
    <nav class="news-breadcrumb" aria-label="Breadcrumb"><a href="/news.html">News &amp; Updates</a><span aria-hidden="true"> › </span><span>${escapeHtml(post.category)}</span></nav>
    <header class="news-article__header">
      <p class="news-badge">${escapeHtml(post.category)}</p>
      <h1>${escapeHtml(post.title)}</h1>
      <p class="news-byline">${byline}</p>
    </header>
    ${cover}
    <div class="news-body">${body}</div>
    ${attachment}
    <footer class="news-share">
      <span>Share this update</span>
      <a href="https://wa.me/?text=${shareText}" target="_blank" rel="noopener noreferrer"><i class="fab fa-whatsapp" aria-hidden="true"></i> WhatsApp</a>
      <a href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}" target="_blank" rel="noopener noreferrer"><i class="fab fa-facebook-f" aria-hidden="true"></i> Facebook</a>
    </footer>
  </article>
  ${related.length ? `<section class="news-related" aria-labelledby="relatedHeading"><h2 id="relatedHeading">More updates</h2><div class="news-grid">${related.map((item, i) => renderCard(item, i + 10)).join('')}</div></section>` : ''}
</main>`;
  return layout({
    title: `${title} | ${SITE_NAME}`,
    description,
    urlPath: postPath(post),
    ogType: 'article',
    image: post.cover?.url || DEFAULT_IMAGE,
    bodyClass: 'news-post-page',
    headExtra: `  <meta property="article:published_time" content="${post.day}">\n  <meta property="article:modified_time" content="${post.updated}">\n  <meta property="article:section" content="${escapeHtml(post.category)}">\n`,
    data: [
      {
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: clip(post.title, 110),
        description: clip(description, 200),
        image: [post.cover?.url || DEFAULT_IMAGE],
        datePublished: post.day,
        dateModified: post.updated,
        articleSection: post.category,
        author: post.author ? {'@type': 'Person', name: post.author} : {'@type': 'Organization', name: SITE_NAME},
        publisher: {'@type': 'Organization', name: SITE_NAME, logo: {'@type': 'ImageObject', url: `${ORIGIN}/logo.jpg`}},
        mainEntityOfPage: {'@type': 'WebPage', '@id': url}
      },
      {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
          {'@type': 'ListItem', position: 1, name: 'Home', item: `${ORIGIN}/`},
          {'@type': 'ListItem', position: 2, name: 'News & Updates', item: `${ORIGIN}/news.html`},
          {'@type': 'ListItem', position: 3, name: post.title, item: url}
        ]
      }
    ],
    main
  }, chrome);
}

function buildFeed(posts) {
  const items = posts.slice(0, 30).map(post => `    <item>
      <title>${xml(post.title)}</title>
      <link>${xml(`${ORIGIN}${postPath(post)}`)}</link>
      <guid isPermaLink="true">${xml(`${ORIGIN}${postPath(post)}`)}</guid>
      <pubDate>${new Date(`${post.day}T06:00:00Z`).toUTCString()}</pubDate>
      <category>${xml(post.category)}</category>
      <description>${xml(post.excerpt)}</description>
    </item>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${SITE_NAME} — News &amp; Updates</title>
    <link>${ORIGIN}/news.html</link>
    <atom:link href="${ORIGIN}/news-feed.xml" rel="self" type="application/rss+xml"/>
    <description>Announcements, event recaps, publications and devotionals from ${SITE_NAME}.</description>
    <language>en-KE</language>
${items}
  </channel>
</rss>
`;
}

// ---------- main ----------
async function main() {
  if (!config.spaceId || !config.deliveryToken) {
    console.warn('[news] No Contentful credentials found; skipping news build.');
    return;
  }
  const chrome = await loadChrome();
  let result;
  try {
    result = await fetchPosts();
  } catch (error) {
    console.warn(`[news] Could not read Contentful (${error.message}); keeping any existing news files.`);
    return;
  }
  if (result.missingType) console.warn(`[news] Content type "${CONTENT_TYPE}" does not exist yet; publishing an empty news page.`);

  const today = new Date().toISOString().slice(0, 10);
  const seen = new Set();
  const posts = result.entries
    .map(entry => normalizePost(entry, result.assets))
    .filter(post => post && post.day <= today && !seen.has(post.slug) && seen.add(post.slug))
    .map(post => ({...post, assets: result.assets}))
    .sort((a, b) => Number(b.featured) - Number(a.featured) || b.day.localeCompare(a.day) || a.title.localeCompare(b.title));

  await rm(newsDir, {recursive: true, force: true});
  await mkdir(newsDir, {recursive: true});
  for (const post of posts) {
    await writeFile(path.join(newsDir, `${post.slug}.html`), buildPost(post, posts, chrome), 'utf8');
  }
  const extras = collectExtras(chrome.snapshot, today);
  await writeFile(path.join(root, 'news.html'), buildListing(posts, chrome, extras), 'utf8');
  await writeFile(path.join(root, 'news-alerts.json'), `${JSON.stringify({generatedAt: new Date().toISOString(), items: buildAlerts(posts, extras)}, null, 2)}\n`, 'utf8');
  await writeFile(path.join(root, 'news-feed.xml'), buildFeed([...posts].sort((a, b) => b.day.localeCompare(a.day))), 'utf8');
  await writeFile(path.join(root, 'news-index.json'), `${JSON.stringify(posts.map(p => ({slug: p.slug, title: p.title, category: p.category, date: p.day, updated: p.updated})), null, 2)}\n`, 'utf8');
  console.log(`[news] Wrote news.html, ${posts.length} post page(s), ${extras.announcements.length} announcement(s), ${extras.events.length} upcoming event(s).`);
}

try {
  await main();
} catch (error) {
  // News must never block a deploy.
  console.warn(`[news] Skipped: ${error.message}`);
}