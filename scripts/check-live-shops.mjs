#!/usr/bin/env node
/**
 * Live-shop DOM canary & BGM coverage pipeline for site-profiles (BGM-1418, BGM-1526).
 *
 * Loads curated board game shop URLs in headless Chromium and tests each shop's
 * live DOM against its matching profile in profiles.json. Separates bot-blocks /
 * WAF challenges (BLOCKED) from real selector breakages (BROKEN).
 *
 * With --match-bgm, extracts game candidates (title, GTIN/EAN, BGG ID), filters
 * out non-games/accessories, dynamically samples up to N=10 product detail pages
 * (PDPs) for page_type="product", resolves candidates against the BGM API, and
 * emits structured coverage metrics (discovery_pct, matched_count, candidate_count,
 * excluded_accessories, misses).
 *
 * Usage:
 *   node scripts/check-live-shops.mjs [--only <substr>] [--match-bgm]
 *     [--markdown-out <file>] [--json-out <file>] [--html-out <file>] [--json]
 *     [--bgm-api <url>] [--pdp-limit <N>]
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import ProfileEngine from '../runtime/index.mjs';
import { formatHtmlReport } from './render-html-report.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const ENGINE_SCRIPT_PATH = resolve(ROOT, 'runtime/profile-engine.js');

const DEFAULT_BGM_API = process.env.BGM_API_URL || 'https://boardgamematcher.com';
const DEFAULT_PDP_LIMIT = 10;
const MAX_MISSES_PER_PAGE = 25;
const RESOLVE_BATCH_SIZE = 60;
const BGM_USER_AGENT = 'BGM-SiteProfiles-Canary/1.0';
const BGM_MIN_INTERVAL_MS = 650;
const BGM_WINDOW_10S_MS = 10_500;
const BGM_MAX_PER_10S = 14;
const BGM_WINDOW_60S_MS = 60_500;
const BGM_MAX_PER_60S = 50;
const BGM_MAX_RETRIES = 4;

const CHALLENGE_RE =
  /just a moment|attention required|verify you are human|cf-browser-verification|captcha|access denied|dost[eę]p zablokowany|click the button below to continue shopping|not a robot|robot check|enter the characters you see below|schaltfl[äa]che unten.*einkauf fortzufahren|geben sie die zeichen ein.*unten sehen|kein roboter|bouton ci-dessous.*continuer vos achats|saisissez les caract[èe]res.*ci-dessous|pas un robot|pulsante qui sotto.*continuare a fare acquisti|inserisci i caratteri.*qui sotto|non sei un robot|przycisk poni[żz]ej.*kontynuowa[ćc] zakupy|wpisz znaki.*poni[żz]ej|nie jeste[śs] robotem|bot[óo]n de abajo.*continuar comprando|introduce los caracteres.*abajo|no eres un robot/i;

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const candidate of [
    'playwright',
    '@playwright/test',
    join(ROOT, '../bgm-companion-extension/node_modules/playwright'),
    join(ROOT, '../bgm-companion-extension/node_modules/@playwright/test'),
    join(ROOT, '../../bgm-companion-extension/node_modules/playwright'),
    join(ROOT, '../../bgm-companion-extension/node_modules/@playwright/test'),
  ]) {
    try {
      const mod = require(candidate);
      if (mod?.chromium) return mod;
    } catch {
      // try next
    }
  }
  throw new Error('Playwright not found. Install playwright or run via npx playwright.');
}

function getSourceCommit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

function matchProfile(profiles, url) {
  return ProfileEngine.matchProfile(profiles, url);
}

function extractHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function deriveShopIdentity(entry, profile) {
  const shopName =
    entry.shop_name ||
    entry.name
      .replace(
        /\s+(?:Search\s*\/\s*Category|Search|Product Page|Board Games|Promotions|Offers|Price Drops|Homepage|Flash Sales)$/i,
        ''
      )
      .trim();
  const shopSlug =
    entry.shop_slug ||
    shopName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  const hostname = extractHostname(entry.url).replace(/^www\./, '');
  const domain = profile?.domain === 'amazon.com' && hostname ? hostname : profile?.domain || hostname;
  return { shopSlug, shopName, domain };
}

const { normalizeExactTitle, buildTitleVariants, cleanTitle: cleanRetailTitle, detectIsExpansion, normalizeGtinsList } = ProfileEngine;

export function filterCandidates(rawCandidates, profile, hostname) {
  const dedup = profile?.filters?.deduplicate !== false;
  const seen = new Set();
  const kept = [];
  let excludedAccessories = 0;

  for (const item of rawCandidates) {
    if (item?.is_accessory || item?.is_bundle) {
      excludedAccessories += 1;
      continue;
    }
    if (item?.is_boardgame_category === false && !item?.bgg_id) {
      excludedAccessories += 1;
      continue;
    }
    const baseName = String(item.name || '').trim();
    if (!baseName) continue;

    const retailClean = cleanRetailTitle(baseName, hostname, {
      brandHints: item.brandHints,
      publisher: item.publisher,
    });
    if (!retailClean) {
      excludedAccessories += 1;
      continue;
    }

    const gtins = normalizeGtinsList(item.gtins, item.gtin);
    const primaryGtin = gtins[0] || null;
    const computedVariants = buildTitleVariants(retailClean, {
      brandHints: item.brandHints,
      publisher: item.publisher,
      hostname,
    });
    const titleVariants = Array.isArray(item.titleVariants) && item.titleVariants.length > 0
      ? [...new Set([...computedVariants, ...item.titleVariants])]
      : computedVariants;

    const key = dedup
      ? item.bgg_id
        ? `bgg:${item.bgg_id}`
        : primaryGtin
          ? `gtin:${primaryGtin}`
          : normalizeExactTitle(retailClean)
      : null;
    if (dedup && key && seen.has(key)) continue;
    if (dedup && key) seen.add(key);

    kept.push({
      rawName: baseName,
      cleanedName: retailClean,
      titleVariants,
      bgg_id: item.bgg_id ?? null,
      gtin: primaryGtin,
      gtins,
      sku: item.sku ?? null,
      publisher: item.publisher ?? null,
      designer: item.designer ?? null,
      playerRange: item.playerRange ?? null,
      external_id: item.external_id ?? null,
      product_url: item.product_url ?? null,
      is_expansion: Boolean(item.is_expansion || detectIsExpansion(retailClean)),
      is_bundle: Boolean(item.is_bundle),
      is_boardgame_category:
        item.is_boardgame_category === undefined ? null : item.is_boardgame_category,
    });
  }

  return { candidates: kept, excludedAccessories };
}

export function findFixturePath(entry, shopSlug, pageType) {
  if (entry.fixture) {
    const abs = resolve(ROOT, entry.fixture);
    if (existsSync(abs)) return abs;
  }
  const fixturesDir = join(ROOT, 'fixtures');
  if (!existsSync(fixturesDir)) return null;

  const exact = join(fixturesDir, `${shopSlug}-${pageType}.html`);
  if (existsSync(exact)) return exact;

  const prefix = `${shopSlug}-${pageType}-`;
  const dated = readdirSync(fixturesDir)
    .filter((f) => f.startsWith(prefix) && f.endsWith('.html'))
    .sort()
    .reverse();
  if (dated.length > 0) return join(fixturesDir, dated[0]);
  return null;
}

/**
 * PlaywrightDocumentAdapter: injects the canonical runtime/profile-engine.js into the live
 * Chromium page and delegates DOM / __NEXT_DATA__ / JSON-LD / GTIN-14 extraction to ProfileEngine.
 */
export function createPlaywrightDocumentAdapter(page, { enginePath = ENGINE_SCRIPT_PATH } = {}) {
  return {
    async extract(profile, pageType, pageUrl) {
      await page.addScriptTag({ path: enginePath });
      return page.evaluate(
        ({ p, type, url }) => {
          const effectiveProfile = { ...p, page_type: type || p.page_type };
          const res = window.ProfileEngine.extractPage(document, url, effectiveProfile, {
            filterAccessories: false,
            requireImage: Boolean(p.card_selector && type !== 'product'),
            includeLinks: type !== 'product',
            includeRawName: true,
          });
          const items = res.items.map((it) => ({
            name: it.name,
            bgg_id: it.bgg_id ?? null,
            gtin: it.gtin ?? null,
            gtins: window.ProfileEngine.normalizeGtinsList(it.gtins, it.gtin),
            sku: it.sku ?? null,
            publisher: it.publisher ?? null,
            ...(Array.isArray(it.brandHints) && it.brandHints.length > 0 ? { brandHints: it.brandHints } : {}),
            designer: it.designer ?? null,
            playerRange: it.playerRange ?? null,
            external_id: it.external_id ?? null,
            product_url: it.product_url ?? null,
            is_expansion: Boolean(it.is_expansion),
            is_bundle: Boolean(it.is_bundle),
            is_boardgame_category:
              it.is_boardgame_category === undefined ? null : it.is_boardgame_category,
            titleVariants: Array.isArray(it.titleVariants) ? it.titleVariants : [],
            ...(it.is_accessory ? { is_accessory: true } : {}),
          }));
          return {
            cards: res.stats.cards,
            titleMatches: res.stats.titleMatches,
            validItems: items.length,
            items,
            samples: items.slice(0, 3).map((i) => i.name),
            links: res.links,
          };
        },
        { p: profile, type: pageType, url: pageUrl }
      );
    },
  };
}

async function extractDomFromPage(page, profile, pageType, pageUrl) {
  return createPlaywrightDocumentAdapter(page).extract(profile, pageType, pageUrl);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfterMs(headerVal, fallbackMs = 11_000) {
  if (!headerVal) return fallbackMs;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(65_000, Math.max(1_000, Math.ceil(secs * 1000) + 500));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.min(65_000, Math.max(1_000, dateMs - Date.now() + 500));
  }
  return fallbackMs;
}

/**
 * Rate-paced, retry-capable client for BGM POST /api/companion/resolve calls.
 * Stays under Cloudflare's 20 req/10s edge limit and the origin's 120 req/60s limit,
 * batches up to 60 candidates per request, and backs off on HTTP 429 / 5xx.
 */
export function createBgmClient(bgmApi) {
  const baseUrl = bgmApi.replace(/\/+$/, '');
  const timestamps = [];
  let lastRequestAt = 0;
  let blockedUntil = 0;
  let queue = Promise.resolve();

  async function waitForSlot() {
    while (true) {
      const now = Date.now();
      while (timestamps.length > 0 && now - timestamps[0] >= BGM_WINDOW_60S_MS) {
        timestamps.shift();
      }

      let waitMs = 0;
      if (blockedUntil > now) {
        waitMs = Math.max(waitMs, blockedUntil - now);
      }
      if (lastRequestAt > 0 && now - lastRequestAt < BGM_MIN_INTERVAL_MS) {
        waitMs = Math.max(waitMs, BGM_MIN_INTERVAL_MS - (now - lastRequestAt));
      }

      const recent10s = timestamps.filter((t) => now - t < BGM_WINDOW_10S_MS);
      if (recent10s.length >= BGM_MAX_PER_10S) {
        waitMs = Math.max(waitMs, recent10s[0] + BGM_WINDOW_10S_MS - now + 50);
      }
      if (timestamps.length >= BGM_MAX_PER_60S) {
        waitMs = Math.max(waitMs, timestamps[0] + BGM_WINDOW_60S_MS - now + 50);
      }

      if (waitMs <= 0) {
        const ts = Date.now();
        timestamps.push(ts);
        lastRequestAt = ts;
        return;
      }
      await sleep(waitMs);
    }
  }

  function schedule(fn) {
    const next = queue.then(fn, fn);
    queue = next.catch(() => {});
    return next;
  }

  async function fetchJsonWithRetry(path, { method = 'GET', body, timeoutMs = 30_000 } = {}) {
    return schedule(async () => {
      for (let attempt = 0; attempt <= BGM_MAX_RETRIES; attempt += 1) {
        await waitForSlot();
        try {
          const res = await fetch(`${baseUrl}${path}`, {
            method,
            headers: {
              'User-Agent': BGM_USER_AGENT,
              ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(timeoutMs),
          });

          if (res.status === 429) {
            const waitMs = parseRetryAfterMs(res.headers.get('retry-after'));
            blockedUntil = Math.max(blockedUntil, Date.now() + waitMs);
            if (attempt < BGM_MAX_RETRIES) {
              console.warn(
                `[bgm-client] HTTP 429 on ${method} ${path}, backing off ${Math.round(waitMs / 1000)}s (retry ${attempt + 1}/${BGM_MAX_RETRIES})`
              );
              await sleep(waitMs);
              continue;
            }
          }

          if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < BGM_MAX_RETRIES) {
            const waitMs = 1500 * 2 ** attempt;
            await sleep(waitMs);
            continue;
          }

          if (!res.ok) {
            const err = new Error(`BGM API HTTP ${res.status} on ${method} ${path}`);
            err.status = res.status;
            throw err;
          }

          return await res.json();
        } catch (err) {
          if (err?.status && err.status !== 429 && err.status < 500) {
            throw err;
          }
          if (attempt >= BGM_MAX_RETRIES) {
            throw err;
          }
          await sleep(1500 * 2 ** attempt);
        }
      }
      throw new Error(`BGM API retries exhausted on ${method} ${path}`);
    });
  }

  return {
    async resolve(items, { shopDomain = null, pageType = 'unknown' } = {}) {
      const list = Array.isArray(items) ? items : [];
      if (list.length === 0) return [];
      const allResults = [];
      for (let start = 0; start < list.length; start += RESOLVE_BATCH_SIZE) {
        const chunk = list.slice(start, start + RESOLVE_BATCH_SIZE);
        const data = await fetchJsonWithRetry('/api/companion/resolve', {
          method: 'POST',
          body: {
            ...(shopDomain ? { shop_domain: shopDomain } : {}),
            page_type: pageType || 'unknown',
            items: chunk,
          },
          timeoutMs: 30_000,
        });
        const batchItems = Array.isArray(data?.items) ? data.items : [];
        for (let i = 0; i < chunk.length; i += 1) {
          allResults.push(batchItems[i] || { matched: false, slug: null, resolved_by: 'miss' });
        }
      }
      return allResults;
    },
  };
}

function buildResolveItemPayload(candidate, nameOverride = null) {
  const payload = {
    name: nameOverride || candidate.cleanedName,
    is_expansion: Boolean(candidate.is_expansion),
  };
  if (Array.isArray(candidate.titleVariants) && candidate.titleVariants.length > 0) {
    payload.title_variants = candidate.titleVariants;
  }
  if (candidate.bgg_id) payload.bgg_id = candidate.bgg_id;
  if (Array.isArray(candidate.gtins) && candidate.gtins.length > 0) {
    payload.gtins = candidate.gtins;
  }
  if (candidate.external_id) payload.external_id = candidate.external_id;
  if (candidate.product_url) payload.product_url = candidate.product_url;
  if (candidate.sku) payload.sku = candidate.sku;
  if (candidate.publisher) payload.publisher = candidate.publisher;
  if (candidate.designer) payload.designer = candidate.designer;
  if (candidate.playerRange) payload.player_range = candidate.playerRange;
  if (candidate.is_bundle) payload.is_bundle = true;
  if (typeof candidate.is_boardgame_category === 'boolean') {
    payload.is_boardgame_category = candidate.is_boardgame_category;
  }
  return payload;
}

async function runResolvePass(client, entries, { shopDomain, pageType }, matchedFlags) {
  if (!entries.length) return;
  const results = await client.resolve(
    entries.map((e) => buildResolveItemPayload(e.candidate, e.name)),
    { shopDomain, pageType }
  );
  for (let i = 0; i < entries.length; i += 1) {
    const r = results[i];
    if (r && r.matched && r.slug) {
      matchedFlags[entries[i].idx] = true;
    }
  }
}

export async function resolveCandidatesWithBgm(
  candidates,
  { bgmApi, bgmClient, sourceUrl, shopDomain, pageType }
) {
  if (!candidates || candidates.length === 0) {
    return {
      candidate_count: 0,
      matched_count: 0,
      discovery_pct: null,
      misses: [],
      miss_urls: {},
    };
  }

  const client = bgmClient || createBgmClient(bgmApi);
  const resolvedShopDomain =
    shopDomain || (sourceUrl ? extractHostname(sourceUrl).replace(/^www\./, '') : null) || null;
  const resolvedPageType = pageType || 'catalog';
  const matchedFlags = new Array(candidates.length).fill(false);

  // Pass 1: batch POST /api/companion/resolve with all extracted signals & title_variants
  const pass1Entries = candidates.map((candidate, idx) => ({ idx, candidate, name: null }));
  await runResolvePass(
    client,
    pass1Entries,
    { shopDomain: resolvedShopDomain, pageType: resolvedPageType },
    matchedFlags
  );

  // Pass 2: retry unmatched titles using strictest cleaned variant (publisher/note stripped)
  const retryEntries = [];
  for (let i = 0; i < candidates.length; i += 1) {
    if (matchedFlags[i] || candidates[i].is_bundle) continue;
    const variants =
      Array.isArray(candidates[i].titleVariants) && candidates[i].titleVariants.length > 0
        ? candidates[i].titleVariants
        : buildTitleVariants(candidates[i].cleanedName, { publisher: candidates[i].publisher });
    const strictest = variants[variants.length - 1];
    if (strictest && strictest !== candidates[i].cleanedName) {
      retryEntries.push({ idx: i, candidate: candidates[i], name: strictest });
    }
  }
  await runResolvePass(
    client,
    retryEntries,
    { shopDomain: resolvedShopDomain, pageType: resolvedPageType },
    matchedFlags
  );

  const matchedCount = matchedFlags.filter(Boolean).length;
  const candidateCount = candidates.length;
  const misses = [];
  const missUrls = {};
  const seenMisses = new Set();
  for (let i = 0; i < candidates.length; i += 1) {
    if (matchedFlags[i]) continue;
    const title = candidates[i].rawName;
    if (candidates[i].product_url && !missUrls[title]) {
      missUrls[title] = candidates[i].product_url;
    }
    if (!seenMisses.has(title)) {
      seenMisses.add(title);
      misses.push(title);
      if (misses.length >= MAX_MISSES_PER_PAGE) break;
    }
  }

  return {
    candidate_count: candidateCount,
    matched_count: matchedCount,
    discovery_pct:
      candidateCount > 0 ? Math.round((1000 * matchedCount) / candidateCount) / 10 : null,
    misses,
    miss_urls: missUrls,
  };
}

async function fetchSinglePage(context, url, profile, pageType) {
  const page = await context.newPage();
  const blockedApiResponses = [];
  page.on('response', (res) => {
    const status = res.status();
    const type = res.request().resourceType();
    if ((type === 'xhr' || type === 'fetch') && (status === 403 || status === 429 || status === 503)) {
      blockedApiResponses.push(`${status} ${res.url().slice(0, 80)}`);
    }
  });

  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    const httpStatus = resp?.status() ?? null;
    const waitSelector =
      pageType === 'product'
        ? profile.primary_selector || profile.selector || profile.card_selector
        : profile.card_selector || profile.selector;
    if (waitSelector) {
      await page.waitForSelector(waitSelector, { timeout: 8000 }).catch(() => {});
    }
    await page.waitForTimeout(1000);

    const title = await page.title().catch(() => '');
    const bodyText = await page.evaluate(() => (document.body?.innerText || '').slice(0, 1000));
    const hasChallengeDom = await page
      .evaluate(() =>
        Boolean(
          document.querySelector(
            'form[action*="validateCaptcha"], input#captchacharacters, #cf-challenge-running, .cf-turnstile'
          )
        )
      )
      .catch(() => false);

    if (
      httpStatus === 202 ||
      httpStatus === 403 ||
      httpStatus === 429 ||
      httpStatus === 503 ||
      hasChallengeDom ||
      CHALLENGE_RE.test(title) ||
      CHALLENGE_RE.test(bodyText)
    ) {
      return {
        outcome: 'BLOCKED',
        httpStatus,
        metrics: { cards: 0, titleMatches: 0, validItems: 0, items: [], samples: [], links: [] },
        detail: `Bot/WAF challenge or HTTP ${httpStatus} (title: "${title.slice(0, 60)}")`,
      };
    }

    if (httpStatus && httpStatus >= 400) {
      return {
        outcome: 'BROKEN',
        httpStatus,
        metrics: { cards: 0, titleMatches: 0, validItems: 0, items: [], samples: [], links: [] },
        detail: `HTTP ${httpStatus}`,
      };
    }

    const metrics = await extractDomFromPage(page, profile, pageType, url);
    return {
      outcome: 'LOADED',
      httpStatus,
      metrics,
      blockedApiResponses,
      detail: '',
    };
  } catch (err) {
    return {
      outcome: 'BLOCKED',
      httpStatus: null,
      metrics: { cards: 0, titleMatches: 0, validItems: 0, items: [], samples: [], links: [] },
      detail: `Navigation error: ${err.message.split('\n')[0]}`,
    };
  } finally {
    await page.close();
  }
}

async function replayFixture(context, fixturePath, profile, pageType, fallbackUrl) {
  const html = readFileSync(fixturePath, 'utf8');
  const page = await context.newPage();
  try {
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    return await extractDomFromPage(page, profile, pageType, fallbackUrl);
  } finally {
    await page.close();
  }
}

function selectMatchingPdpLinks(links, productProfile, limit) {
  if (!productProfile?.url_pattern || !Array.isArray(links)) return [];
  let re;
  try {
    re = new RegExp(productProfile.url_pattern, 'i');
  } catch {
    return [];
  }
  const unique = [];
  const seen = new Set();
  for (const raw of links) {
    const clean = raw.split('#')[0];
    if (seen.has(clean)) continue;
    if (re.test(clean)) {
      seen.add(clean);
      unique.push(clean);
      if (unique.length >= limit) break;
    }
  }
  return unique;
}

async function checkShop(
  context,
  entry,
  profiles,
  { matchBgm, bgmApi, bgmClient, pdpLimit, harvestedLinksByDomain, allCanaryShops }
) {
  const profile = matchProfile(profiles, entry.url);
  const pageType = entry.page_type || profile?.page_type || 'catalog';
  const region = entry.region || profile?.region || 'GLOBAL';
  const isPublic =
    typeof entry.public === 'boolean'
      ? entry.public
      : typeof profile?.public === 'boolean'
        ? profile.public
        : Boolean(profile?.catalog_badges || profile?.product_overlay);
  const { shopSlug, shopName, domain } = deriveShopIdentity(entry, profile);
  const measuredAt = new Date().toISOString();

  const baseResult = {
    ...entry,
    shop_slug: shopSlug,
    shop_name: shopName,
    domain,
    region,
    is_public: isPublic,
    page_type: pageType,
    profileName: profile?.name || null,
    profile_name: profile?.name || null,
    catalogBadges: Boolean(profile?.catalog_badges),
    waf_blocked: false,
    sample_source: 'live',
    pdp_sampled: null,
    candidate_count: 0,
    matched_count: 0,
    excluded_accessories: 0,
    discovery_pct: null,
    misses: [],
    miss_urls: {},
    error_detail: null,
    measured_at: measuredAt,
  };

  if (!profile) {
    return {
      ...baseResult,
      status: 'BROKEN',
      httpStatus: null,
      http_status: null,
      cards: 0,
      validItems: 0,
      valid_items: 0,
      samples: [],
      detail: 'No profile in profiles.json matched this URL',
      error_detail: 'No profile in profiles.json matched this URL',
    };
  }

  // Dynamic PDP sampling (N <= 10) for page_type="product" in --match-bgm mode
  if (matchBgm && pageType === 'product') {
    let pdpUrls = [];
    if (Array.isArray(entry.pdp_urls) && entry.pdp_urls.length > 0) {
      pdpUrls = entry.pdp_urls.slice(0, pdpLimit);
    } else {
      const existingLinks = harvestedLinksByDomain.get(domain) || [];
      pdpUrls = selectMatchingPdpLinks(existingLinks, profile, pdpLimit);

      if (pdpUrls.length === 0) {
        const sibling = allCanaryShops.find(
          (s) =>
            s.url !== entry.url &&
            (s.page_type === 'catalog' || s.page_type === 'homepage') &&
            deriveShopIdentity(s, matchProfile(profiles, s.url)).domain === domain
        );
        const sourceUrl = entry.pdp_source_url || sibling?.url || null;
        if (sourceUrl) {
          const sourceProfile = matchProfile(profiles, sourceUrl);
          if (sourceProfile) {
            const fetched = await fetchSinglePage(context, sourceUrl, sourceProfile, 'catalog');
            if (fetched.outcome === 'LOADED' && fetched.metrics.links.length > 0) {
              harvestedLinksByDomain.set(domain, fetched.metrics.links);
              pdpUrls = selectMatchingPdpLinks(fetched.metrics.links, profile, pdpLimit);
            }
          }
        }
      }
    }

    if (pdpUrls.length === 0 && entry.url) {
      pdpUrls = [entry.url];
    }

    const rawItems = [];
    let blockedCount = 0;
    let firstHttpStatus = null;
    let lastError = null;

    for (const pdpUrl of pdpUrls) {
      const res = await fetchSinglePage(context, pdpUrl, profile, 'product');
      if (firstHttpStatus === null && res.httpStatus !== null) firstHttpStatus = res.httpStatus;
      if (res.outcome === 'BLOCKED') {
        blockedCount += 1;
        lastError = res.detail;
      } else if (res.outcome === 'BROKEN') {
        lastError = res.detail;
      } else if (res.metrics.items.length > 0) {
        rawItems.push(...res.metrics.items);
      }
    }

    const hostname = extractHostname(pdpUrls[0] || entry.url);
    const allBlocked = blockedCount > 0 && rawItems.length === 0 && blockedCount === pdpUrls.length;

    if (allBlocked) {
      const fixturePath = findFixturePath(entry, shopSlug, pageType);
      let coverage = { candidate_count: 0, matched_count: 0, discovery_pct: null, misses: [] };
      let excludedAccessories = 0;
      let sampleSource = 'live';
      let validItems = 0;
      let samples = [];

      if (fixturePath) {
        const fxMetrics = await replayFixture(context, fixturePath, profile, pageType, entry.url);
        const filtered = filterCandidates(fxMetrics.items, profile, hostname);
        excludedAccessories = filtered.excludedAccessories;
        coverage = await resolveCandidatesWithBgm(filtered.candidates, {
          bgmApi,
          bgmClient,
          sourceUrl: entry.url,
          shopDomain: domain,
          pageType,
        });
        sampleSource = 'fixture';
        validItems = fxMetrics.validItems;
        samples = fxMetrics.samples;
      }

      return {
        ...baseResult,
        status: 'BLOCKED',
        waf_blocked: true,
        sample_source: sampleSource,
        httpStatus: firstHttpStatus,
        http_status: firstHttpStatus,
        cards: 0,
        validItems,
        valid_items: validItems,
        pdp_sampled: pdpUrls.length,
        samples,
        ...coverage,
        excluded_accessories: excludedAccessories,
        detail: `${lastError || 'WAF blocked PDP sample'}${sampleSource === 'fixture' ? ' (replayed fixture)' : ''}`,
        error_detail: lastError || 'WAF blocked PDP sample',
      };
    }

    const filtered = filterCandidates(rawItems, profile, hostname);
    const coverage = await resolveCandidatesWithBgm(filtered.candidates, {
      bgmApi,
      bgmClient,
      sourceUrl: pdpUrls[0] || entry.url,
      shopDomain: domain,
      pageType,
    });
    const minItems = entry.minItems ?? 1;
    const status = rawItems.length >= minItems ? 'OK' : 'BROKEN';
    const detail =
      status === 'OK'
        ? `PDP sample ${pdpUrls.length}: ${coverage.matched_count}/${coverage.candidate_count} matched (${coverage.discovery_pct ?? 0}%)`
        : lastError || `PDP sample ${pdpUrls.length}: valid=${rawItems.length} < ${minItems}`;

    return {
      ...baseResult,
      status,
      waf_blocked: blockedCount > 0,
      sample_source: 'live',
      httpStatus: firstHttpStatus,
      http_status: firstHttpStatus,
      cards: rawItems.length,
      validItems: rawItems.length,
      valid_items: rawItems.length,
      pdp_sampled: pdpUrls.length,
      samples: rawItems.slice(0, 3).map((i) => i.name),
      ...coverage,
      excluded_accessories: filtered.excludedAccessories,
      detail,
      error_detail: status === 'BROKEN' ? detail : null,
    };
  }

  // Standard single-page check (catalog, promos, homepage, or non-match-bgm product)
  const fetched = await fetchSinglePage(context, entry.url, profile, pageType);
  const hostname = extractHostname(entry.url);

  if (fetched.outcome === 'LOADED' && fetched.metrics.links.length > 0) {
    const prev = harvestedLinksByDomain.get(domain) || [];
    harvestedLinksByDomain.set(domain, [...new Set([...prev, ...fetched.metrics.links])]);
  }

  let status;
  let detail;
  if (fetched.outcome === 'BLOCKED') {
    status = 'BLOCKED';
    detail = fetched.detail;
  } else if (fetched.outcome === 'BROKEN') {
    status = 'BROKEN';
    detail = fetched.detail;
  } else {
    const minItems = entry.minItems ?? (pageType === 'product' ? 1 : 5);
    status = fetched.metrics.validItems >= minItems ? 'OK' : 'BROKEN';
    if (
      status === 'BROKEN' &&
      fetched.metrics.validItems === 0 &&
      fetched.blockedApiResponses?.length > 0
    ) {
      status = 'BLOCKED';
      detail = `Bot/WAF blocked catalog API (${fetched.blockedApiResponses[0]})`;
    } else if (status === 'OK') {
      detail = `samples: ${fetched.metrics.samples.map((s) => `"${s.slice(0, 35)}"`).join(', ')}`;
    } else {
      detail = `cards=${fetched.metrics.cards} (card_selector="${profile.card_selector || ''}"), titles=${fetched.metrics.titleMatches} (selector="${profile.selector || ''}"), valid=${fetched.metrics.validItems} < ${minItems}`;
    }
  }

  if (status === 'BLOCKED') {
    let coverage = { candidate_count: 0, matched_count: 0, discovery_pct: null, misses: [] };
    let excludedAccessories = 0;
    let sampleSource = 'live';
    let validItems = 0;
    let cards = 0;
    let samples = [];

    if (matchBgm) {
      const fixturePath = findFixturePath(entry, shopSlug, pageType);
      if (fixturePath) {
        const fxMetrics = await replayFixture(context, fixturePath, profile, pageType, entry.url);
        const filtered = filterCandidates(fxMetrics.items, profile, hostname);
        excludedAccessories = filtered.excludedAccessories;
        coverage = await resolveCandidatesWithBgm(filtered.candidates, {
          bgmApi,
          bgmClient,
          sourceUrl: entry.url,
          shopDomain: domain,
          pageType,
        });
        sampleSource = 'fixture';
        validItems = fxMetrics.validItems;
        cards = fxMetrics.cards;
        samples = fxMetrics.samples;
        detail = `${detail} (replayed fixture: ${coverage.matched_count}/${coverage.candidate_count})`;
      }
    }

    return {
      ...baseResult,
      status: 'BLOCKED',
      waf_blocked: true,
      sample_source: sampleSource,
      httpStatus: fetched.httpStatus,
      http_status: fetched.httpStatus,
      cards,
      validItems,
      valid_items: validItems,
      samples,
      ...coverage,
      excluded_accessories: excludedAccessories,
      detail,
      error_detail: detail,
    };
  }

  let coverage = { candidate_count: 0, matched_count: 0, discovery_pct: null, misses: [] };
  let excludedAccessories = 0;

  if (matchBgm && status === 'OK') {
    const filtered = filterCandidates(fetched.metrics.items, profile, hostname);
    excludedAccessories = filtered.excludedAccessories;
    coverage = await resolveCandidatesWithBgm(filtered.candidates, {
      bgmApi,
      bgmClient,
      sourceUrl: entry.url,
      shopDomain: domain,
      pageType,
    });
    detail = `${coverage.matched_count}/${coverage.candidate_count} matched (${coverage.discovery_pct ?? 0}%)${excludedAccessories > 0 ? `, -${excludedAccessories} acc` : ''}`;
  }

  return {
    ...baseResult,
    status,
    waf_blocked: false,
    sample_source: 'live',
    httpStatus: fetched.httpStatus,
    http_status: fetched.httpStatus,
    cards: fetched.metrics.cards,
    validItems: fetched.metrics.validItems,
    valid_items: fetched.metrics.validItems,
    samples: fetched.metrics.samples,
    ...coverage,
    excluded_accessories: excludedAccessories,
    detail,
    error_detail: status === 'BROKEN' ? detail : null,
  };
}

function buildCoverageReport(results) {
  const ok = results.filter((r) => r.status === 'OK').length;
  const blocked = results.filter((r) => r.status === 'BLOCKED').length;
  const broken = results.filter((r) => r.status === 'BROKEN').length;
  const totalCandidates = results.reduce((acc, r) => acc + (r.candidate_count || 0), 0);
  const totalMatched = results.reduce((acc, r) => acc + (r.matched_count || 0), 0);
  const overallDiscoveryPct =
    totalCandidates > 0 ? Math.round((1000 * totalMatched) / totalCandidates) / 10 : null;

  return {
    ran_at: new Date().toISOString(),
    source_commit: getSourceCommit(),
    summary: {
      total: results.length,
      ok,
      blocked,
      broken,
      candidate_count: totalCandidates,
      matched_count: totalMatched,
      overall_discovery_pct: overallDiscoveryPct,
    },
    entries: results.map((r) => ({
      shop_slug: r.shop_slug,
      shop_name: r.shop_name,
      domain: r.domain,
      region: r.region,
      is_public: r.is_public,
      page_type: r.page_type,
      url: r.url,
      profile_name: r.profile_name,
      status: r.status,
      waf_blocked: r.waf_blocked,
      sample_source: r.sample_source,
      http_status: r.http_status,
      cards: r.cards,
      valid_items: r.valid_items,
      pdp_sampled: r.pdp_sampled,
      candidate_count: r.candidate_count,
      matched_count: r.matched_count,
      excluded_accessories: r.excluded_accessories,
      discovery_pct: r.discovery_pct,
      misses: r.misses,
      miss_urls: r.miss_urls || {},
      error_detail: r.error_detail,
      measured_at: r.measured_at,
    })),
  };
}

function formatMarkdown(results, matchBgm) {
  const ok = results.filter((r) => r.status === 'OK').length;
  const blocked = results.filter((r) => r.status === 'BLOCKED').length;
  const broken = results.filter((r) => r.status === 'BROKEN').length;

  const lines = [
    `## Live-Shop DOM Canary Report (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`,
    '',
    `**Summary:** ${ok} OK · ${broken} BROKEN · ${blocked} BLOCKED (WAF/timeout) — ${results.length} total`,
    '',
  ];

  if (matchBgm) {
    lines.push(
      '| Region | Shop | Type | Public | Status | Matched | Discovery % | Source | Details |',
      '| --- | --- | --- | --- | --- | ---: | ---: | --- | --- |'
    );
    for (const r of results) {
      const icon = r.status === 'OK' ? '✅ OK' : r.status === 'BLOCKED' ? '⚠️ BLOCKED' : '❌ BROKEN';
      const pub = r.is_public ? 'yes' : 'no';
      const matched =
        r.candidate_count > 0 ? `${r.matched_count}/${r.candidate_count}` : '-';
      const pct = r.discovery_pct !== null ? `${r.discovery_pct.toFixed(1)}%` : '-';
      lines.push(
        `| ${r.region} | [${r.name}](${r.url}) | ${r.page_type} | ${pub} | ${icon} | ${matched} | ${pct} | ${r.sample_source} | ${r.detail.replace(/\|/g, '\\|')} |`
      );
    }
  } else {
    lines.push(
      '| Region | Shop | Badges | Status | HTTP | Cards | Valid | Details |',
      '| --- | --- | --- | --- | ---: | ---: | ---: | --- |'
    );
    for (const r of results) {
      const icon = r.status === 'OK' ? '✅ OK' : r.status === 'BLOCKED' ? '⚠️ BLOCKED' : '❌ BROKEN';
      const badges = r.catalogBadges ? 'yes' : 'extract-only';
      lines.push(
        `| ${r.region} | [${r.name}](${r.url}) | ${badges} | ${icon} | ${r.httpStatus ?? '-'} | ${r.cards} | ${r.validItems} | ${r.detail.replace(/\|/g, '\\|')} |`
      );
    }
  }

  lines.push('');
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] || null : null;
  };

  const onlyFilter = (getArg('--only') || '').toLowerCase() || null;
  const mdOut = getArg('--markdown-out');
  const jsonOut = getArg('--json-out');
  const htmlOut = getArg('--html-out');
  const asJson = args.includes('--json');
  const matchBgm = args.includes('--match-bgm');
  const bgmApi = getArg('--bgm-api') || DEFAULT_BGM_API;
  const pdpLimit = Math.max(1, Math.min(20, Number(getArg('--pdp-limit')) || DEFAULT_PDP_LIMIT));

  const { profiles } = JSON.parse(readFileSync(join(ROOT, 'profiles.json'), 'utf8'));
  const { shops } = JSON.parse(readFileSync(join(ROOT, 'canary-urls.json'), 'utf8'));

  const selected = onlyFilter
    ? shops.filter(
        (s) =>
          s.name.toLowerCase().includes(onlyFilter) ||
          s.url.toLowerCase().includes(onlyFilter) ||
          (s.region || '').toLowerCase() === onlyFilter ||
          (s.page_type || '').toLowerCase() === onlyFilter
      )
    : shops;

  // Order catalog/homepage/promos before product pages so PDP checks can reuse harvested links
  const ordered = [
    ...selected.filter((s) => s.page_type !== 'product'),
    ...selected.filter((s) => s.page_type === 'product'),
  ];

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    bypassCSP: true,
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    locale: 'en-US',
    viewport: { width: 1280, height: 800 },
  });

  const bgmClient = matchBgm ? createBgmClient(bgmApi) : null;
  const harvestedLinksByDomain = new Map();
  const results = [];
  for (const shop of ordered) {
    const res = await checkShop(context, shop, profiles, {
      matchBgm,
      bgmApi,
      bgmClient,
      pdpLimit,
      harvestedLinksByDomain,
      allCanaryShops: shops,
    });
    results.push(res);
  }

  await browser.close();

  const report = buildCoverageReport(results);
  const md = formatMarkdown(results, matchBgm);
  if (mdOut) writeFileSync(mdOut, md, 'utf8');
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
  if (htmlOut) writeFileSync(htmlOut, formatHtmlReport(report), 'utf8');

  if (asJson) {
    console.log(JSON.stringify(matchBgm ? report : results, null, 2));
  } else {
    console.log(md);
  }

  // Only BROKEN fails the canary; BLOCKED (WAF) never fails the workflow.
  const broken = results.filter((r) => r.status === 'BROKEN');
  if (broken.length > 0) {
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(2);
  });
}
