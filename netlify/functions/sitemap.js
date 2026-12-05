/**
 * Dynamic sitemap for published static pages.
 * The archive's last modification is taken from the merged CMS sources.
 */
import {fetchContentful} from "../../assets/js/content/contentful-provider.js";
import {fetchSupabase} from "../../assets/js/content/supabase-provider.js";
const STATIC_PATHS = [
  "/",
  "/about.html",
  "/contact.html",
  "/ministries.html",
  "/projects.html",
  "/sermons.html",
  "/gallery.html",
  "/news.html",
  "/live.html",
  "/prayer-wall.html",
  "/give.html",
  "/privacy.html",
  "/accessibility.html"
];

// Always the canonical production origin. Netlify's URL variable can be the old
// netlify.app address, which is exactly what must never appear in the sitemap.
const SITE_ORIGIN = (process.env.SITE_ORIGIN || "https://aicegertonchapel.org").replace(/\/+$/, "");

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, character => ({
    "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", "\"": "&quot;"
  }[character]));
}

// news-index.json is written by scripts/build-news.mjs at build time.
async function newsPosts() {
  try {
    const response = await fetch(`${SITE_ORIGIN}/news-index.json`, {signal: AbortSignal.timeout(2500)});
    if (!response.ok) return [];
    const posts = await response.json();
    return Array.isArray(posts) ? posts.filter(post => post && /^[a-z0-9-]+$/.test(post.slug || "")) : [];
  } catch (error) {
    console.error("Sitemap could not read news-index.json.", error.message);
    return [];
  }
}

async function latestSermonUpdatedAt() {
  const config = {
    contentful: {
      spaceId: process.env.CONTENTFUL_SPACE_ID,
      environment: process.env.CONTENTFUL_ENV || process.env.CONTENTFUL_ENVIRONMENT || "Church-Website",
      deliveryToken: process.env.CONTENTFUL_DELIVERY_TOKEN
    },
    supabase: {
      url: process.env.SUPABASE_URL,
      anonKey: process.env.SUPABASE_ANON_KEY
    }
  };
  const results = await Promise.allSettled([
    fetchContentful("sermons", {signal: AbortSignal.timeout(5000), config}),
    fetchSupabase("sermons", {signal: AbortSignal.timeout(5000), config})
  ]);
  const items = results.filter(result => result.status === "fulfilled").flatMap(result => result.value);
  if (!items.length && results.every(result => result.status === "rejected")) {
    throw new AggregateError(results.map(result => result.reason), "No CMS source could provide sermons.");
  }
  const timestamps = items.map(item => Date.parse(item.updatedAt || item.date)).filter(value => !Number.isNaN(value));
  return timestamps.length ? new Date(Math.max(...timestamps)).toISOString().slice(0, 10) : null;
}

export const handler = async () => {
  const siteUrl = SITE_ORIGIN;
  const today = new Date().toISOString().slice(0, 10);
  let archiveLastmod = today;
  try {
    archiveLastmod = (await latestSermonUpdatedAt()) || today;
  } catch (error) {
    console.error("Sitemap could not read CMS update time.", error.message);
    try {
      const response = await fetch(`${siteUrl}/content-snapshot.json`, {signal: AbortSignal.timeout(2500)});
      if (!response.ok) throw new Error(`Snapshot returned HTTP ${response.status}.`);
      const snapshot = await response.json();
      const timestamps = (snapshot.sermons || [])
        .map(item => Date.parse(item.updatedAt || item.date))
        .filter(value => !Number.isNaN(value));
      if (timestamps.length) archiveLastmod = new Date(Math.max(...timestamps)).toISOString().slice(0, 10);
    } catch (snapshotError) {
      console.error("Sitemap could not read content snapshot.", snapshotError.message);
    }
  }

  const posts = await newsPosts();
  const newsLastmod = posts.length
    ? posts.map(post => post.updated || post.date).sort().pop()
    : today;
  const entries = [
    ...STATIC_PATHS.map(path => ({
      path,
      lastmod: path === "/sermons.html" ? archiveLastmod : path === "/news.html" ? newsLastmod : today
    })),
    ...posts.map(post => ({path: `/news/${post.slug}.html`, lastmod: post.updated || post.date || today}))
  ];
  const urls = entries
    .map(({path, lastmod}) => `<url><loc>${escapeXml(siteUrl + path)}</loc><lastmod>${lastmod}</lastmod></url>`)
    .join("");
  return {
    statusCode: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=900"
    },
    body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`
  };
};