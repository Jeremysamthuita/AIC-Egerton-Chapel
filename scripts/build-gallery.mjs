/**
 * Gallery page generator for AIC Egerton Chapel ("Moments Captured").
 *
 * Reads the `gallery` records that build-content-snapshot.mjs already put in
 * content-snapshot.json (the same data the About carousel uses) and writes gallery.html.
 * It does NOT change the snapshot, normalize.js, prerender-content.mjs, the Contentful
 * models or any existing card, and it never fails the Netlify build.
 * Run it AFTER prerender-content.mjs.
 */
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as prerender from './prerender-content.mjs';

const {escapeHtml, safeHttpsUrl} = prerender;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const snapshotPath = path.join(root, 'content-snapshot.json');
const ORIGIN = (process.env.SITE_ORIGIN || 'https://aicegertonchapel.org').replace(/\/+$/, '');
const SITE_NAME = 'AIC Egerton Chapel';
const DEFAULT_IMAGE = `${ORIGIN}/theme.png`;
const GENERIC_ALT = /^(carousel|image|photo|picture|gallery|gallery photo|slide)\s*\d*$/i;

const arr = value => Array.isArray(value) ? value : [];
const shortHash = value => createHash('sha1').update(String(value)).digest('hex').slice(0, 10);
const jsonLd = data => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
};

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

// A stable id per photo (the Contentful asset id), so shared links like #photo-<id> keep working
// when photos are added or reordered.
function photoId(url) {
  const match = new URL(url).pathname.match(/\/([A-Za-z0-9_-]{8,40})\/[0-9a-f]{32}\//);
  return match ? match[1] : shortHash(url);
}

function fileName(url) {
  const last = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '');
  const clean = last.replace(/[^\w.\- ]+/g, '_').trim();
  return clean || 'aic-egerton-chapel-photo.jpg';
}

function collectPhotos(snapshot) {
  const seen = new Set();
  const photos = [];
  for (const item of arr(snapshot?.gallery)) {
    const urls = Array.isArray(item.images) && item.images.length ? item.images : [item.imageUrl];
    for (const raw of urls) {
      const url = safeHttpsUrl(typeof raw === 'string' ? raw : raw?.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      photos.push({
        url,
        id: photoId(url),
        name: fileName(url),
        alt: String(item.alt || '').trim(),
        caption: String(item.caption || item.title || '').trim()
      });
    }
  }
  return photos;
}

function altFor(photo, index, total) {
  if (photo.alt && !GENERIC_ALT.test(photo.alt)) return photo.alt;
  if (photo.caption) return photo.caption;
  return `Moments captured at ${SITE_NAME}, photo ${index + 1} of ${total}`;
}

// ---------- shared site chrome (same partials every other page uses) ----------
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
  const snapshot = await readFile(snapshotPath, 'utf8').then(JSON.parse);
  let footerHtml = footer.trim();
  footerHtml = replaceMarker(footerHtml, 'SERVICE_TIMES', prerender.renderServiceTimes(arr(snapshot.service_times)));
  if (typeof prerender.renderAnnouncements === 'function') {
    footerHtml = replaceMarker(footerHtml, 'ANNOUNCEMENTS', prerender.renderAnnouncements(arr(snapshot.announcements)));
  }
  return {
    header: header.trim().replace('<li><a href="/gallery.html">', '<li><a href="/gallery.html" class="active" aria-current="page">'),
    footer: footerHtml,
    snapshot
  };
}

// ---------- markup ----------
const ICON_SPRITE = `<svg class="g-sprite" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute">
    <symbol id="i-heart" viewBox="0 0 24 24"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></symbol>
    <symbol id="i-share" viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></symbol>
    <symbol id="i-download" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></symbol>
    <symbol id="i-expand" viewBox="0 0 24 24"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></symbol>
    <symbol id="i-pause" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></symbol>
    <symbol id="i-play" viewBox="0 0 24 24"><polygon points="6 3 20 12 6 21 6 3"/></symbol>
    <symbol id="i-close" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></symbol>
    <symbol id="i-prev" viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></symbol>
    <symbol id="i-next" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></symbol>
  </svg>`;

const icon = name => `<svg class="g-icon" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`;

function actionButtons(n) {
  return [
    `<button type="button" class="g-btn" data-act="share" aria-label="Share photo ${n}">${icon('share')}</button>`,
    `<button type="button" class="g-btn g-like" data-act="like" aria-pressed="false" aria-label="Like photo ${n}">${icon('heart')}</button>`,
    `<button type="button" class="g-btn" data-act="download" aria-label="Download photo ${n}">${icon('download')}</button>`,
    `<button type="button" class="g-btn" data-act="preview" aria-label="Preview photo ${n}">${icon('expand')}</button>`
  ].join('');
}

function renderTile(photo, index, total) {
  const alt = escapeHtml(altFor(photo, index, total));
  const eager = index < 6;
  const srcset = [480, 800, 1200].map(w => `${escapeHtml(sized(photo.url, w))} ${w}w`).join(', ');
  return `<figure class="g-tile" data-id="${escapeHtml(photo.id)}" data-full="${escapeHtml(photo.url)}" data-big="${escapeHtml(sized(photo.url, 1800))}" data-name="${escapeHtml(photo.name)}"${photo.caption ? ` data-caption="${escapeHtml(photo.caption)}"` : ''}><img src="${escapeHtml(sized(photo.url, 640))}" srcset="${srcset}" sizes="(min-width: 1400px) 20vw, (min-width: 1000px) 25vw, (min-width: 700px) 33vw, 50vw" alt="${alt}" loading="${eager ? 'eager' : 'lazy'}" decoding="async"><div class="g-actions" role="group" aria-label="Actions for photo ${index + 1}">${actionButtons(index + 1)}</div></figure>`;
}

function buildPage(photos, chrome) {
  const total = photos.length;
  const canonical = `${ORIGIN}/gallery.html`;
  const description = 'Browse photos of worship, fellowship, ministries and events at AIC Egerton Chapel in Njoro, Kenya.';
  const title = 'Photo Gallery — Moments Captured | AIC Egerton Chapel';
  const ogImage = photos[0] ? sized(photos[0].url, 1200) : DEFAULT_IMAGE;
  const gallery = total
    ? `<section class="gallery-section" aria-labelledby="galleryHeading">
    <div class="gallery-toolbar">
      <h2 id="galleryHeading">All photos</h2>
      <button type="button" class="g-btn g-btn--dark" id="gMotion" aria-label="Pause scrolling photos" hidden><svg class="g-icon" aria-hidden="true" focusable="false"><use href="#i-pause"></use></svg></button>
    </div>
    <div class="g-stage" id="gStage">${photos.map((photo, i) => renderTile(photo, i, total)).join('')}</div>
  </section>`
    : '<p class="gallery-empty">Photos will appear here soon. Please check back.</p>';
  const lightbox = total
    ? `<dialog class="g-lightbox" id="gLightbox" aria-label="Photo preview">
    <div class="g-lightbox__bar">
      <span class="g-lightbox__count" id="gCount"></span>
      <button type="button" class="g-btn" data-act="close" aria-label="Close preview">${icon('close')}</button>
    </div>
    <div class="g-lightbox__stage">
      <button type="button" class="g-btn g-nav g-nav--prev" data-act="prev" aria-label="Previous photo">${icon('prev')}</button>
      <img class="g-lightbox__img" id="gLightboxImg" alt="">
      <button type="button" class="g-btn g-nav g-nav--next" data-act="next" aria-label="Next photo">${icon('next')}</button>
    </div>
    <div class="g-lightbox__actions" id="gLightboxActions" data-id="" role="group" aria-label="Photo actions">
      <button type="button" class="g-btn" data-act="share" aria-label="Share this photo">${icon('share')}</button>
      <button type="button" class="g-btn g-like" data-act="like" aria-pressed="false" aria-label="Like this photo">${icon('heart')}</button>
      <button type="button" class="g-btn" data-act="download" aria-label="Download this photo">${icon('download')}</button>
    </div>
    <p class="g-lightbox__caption" id="gCaption"></p>
  </dialog>`
    : '';
  const main = `<main id="main" class="gallery-main">
  <header class="gallery-hero">
    <div class="gallery-hero__bg" aria-hidden="true"></div>
    <div class="gallery-hero__inner">
      <p class="gallery-eyebrow">Photo gallery</p>
      <h1>Moments Captured</h1>
      <p class="gallery-lead">Worship, fellowship and service at ${SITE_NAME}, seen through the lens.</p>
      ${total ? `<p class="gallery-count">${total} photo${total === 1 ? '' : 's'}</p>` : ''}
    </div>
  </header>
  ${gallery}
  ${lightbox}
  <div class="g-toast" id="gToast" role="status" aria-live="polite"></div>
  ${ICON_SPRITE}
</main>`;
  const data = [{
    '@context': 'https://schema.org',
    '@type': 'ImageGallery',
    name: `Moments Captured — ${SITE_NAME} photo gallery`,
    url: canonical,
    description,
    isPartOf: {'@type': 'WebSite', name: SITE_NAME, url: `${ORIGIN}/`},
    image: photos.slice(0, 30).map((photo, i) => ({
      '@type': 'ImageObject',
      contentUrl: photo.url,
      name: clip(altFor(photo, i, total), 110),
      creditText: SITE_NAME,
      creator: {'@type': 'Organization', name: SITE_NAME}
    }))
  }];
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${canonical}">
  <meta name="robots" content="index,follow,max-image-preview:large">
  <meta name="theme-color" content="#800000">
  <link rel="icon" href="/favicon.ico">
  <link rel="apple-touch-icon" href="/logo.jpg">
  <link rel="manifest" href="/manifest.webmanifest">
  <meta property="og:site_name" content="${SITE_NAME}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${escapeHtml(ogImage)}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="preload" href="/content-snapshot.json" as="fetch" crossorigin>
  <meta name="content-version" content="${escapeHtml(chrome.snapshot.version || '')}">
  <meta name="content-generated-at" content="${escapeHtml(chrome.snapshot.generatedAt || '')}">
  <script defer src="/assets/js/content/content-bootstrap.js"></script>
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.1.0/css/all.min.css">
  <link rel="stylesheet" href="/site-chrome.css">
  <link rel="stylesheet" href="/nav-modern.css">
  <link rel="stylesheet" href="/assets/css/gallery.css">
  <script src="/nav-modern.js" defer></script>
  ${data.map(jsonLd).join('\n  ')}
</head>
<body class="gallery-page">
  <!--CHROME:HEADER:START-->
${chrome.header}
<!--CHROME:HEADER:END-->
${main}
  <!--CHROME:FOOTER:START-->
${chrome.footer}
<!--CHROME:FOOTER:END-->
  <script src="/site-config.js"></script>
  <script src="/assets/js/site-chrome.js"></script>
  <script src="/assets/js/gallery.js" defer></script>
</body>
</html>
`;
}

// ---------- main ----------
try {
  const chrome = await loadChrome();
  const photos = collectPhotos(chrome.snapshot);
  await writeFile(path.join(root, 'gallery.html'), buildPage(photos, chrome), 'utf8');
  console.log(`[gallery] Wrote gallery.html with ${photos.length} photo(s).`);
} catch (error) {
  // The gallery must never block a deploy.
  console.warn(`[gallery] Skipped: ${error.message}`);
}