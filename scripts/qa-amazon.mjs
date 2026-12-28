#!/usr/bin/env node
/**
 * Local Amazon HTML sanitizer & fixture inspector (`npm run qa:amazon`).
 * Strictly zero WAF/CAPTCHA bypass — operates on locally saved HTML files from a browser.
 *
 * Usage:
 *   npm run qa:amazon -- --in <saved-amazon.html> --url <https://www.amazon.fr/dp/B07FCLL8JB>
 *     [--out fixtures/amazon-fr-product-2026-12-28.html]
 *     [--append-corpus --id fr-dp-azul --category pdp_game]
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ProfileEngine from '../runtime/index.mjs';
import { parseHtmlDocument } from '../tests/helpers/html-dom.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const TRACKING_QUERY_PARAMS = new Set([
  'qid',
  'sr',
  'ref',
  'ref_',
  'crid',
  'sprefix',
  'dib',
  'dib_tag',
  'keywords',
  'pf_rd_p',
  'pf_rd_r',
  'pd_rd_w',
  'pd_rd_r',
  'pd_rd_wg',
  'content-id',
  'psc',
]);

function stripTrackingParams(rawUrl) {
  try {
    const parsed = new URL(rawUrl, 'https://www.amazon.com');
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_QUERY_PARAMS.has(key) || /^(?:pf_rd_|pd_rd_|utm_)/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    if (/^https?:\/\//i.test(rawUrl)) {
      return parsed.href;
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return rawUrl;
  }
}

function stripElementById(html, id) {
  const openRe = new RegExp(`<([a-z0-9]+)\\b[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*>`, 'gi');
  let out = html;
  let match;
  while ((match = openRe.exec(out)) !== null) {
    const tag = match[1];
    const start = match.index;
    const tagRe = new RegExp(`<(\\/)?${tag}\\b[^>]*>`, 'gi');
    tagRe.lastIndex = start;
    let depth = 0;
    let end = -1;
    let tm;
    while ((tm = tagRe.exec(out)) !== null) {
      if (tm[1]) depth -= 1;
      else if (!tm[0].endsWith('/>')) depth += 1;
      if (depth === 0) {
        end = tm.index + tm[0].length;
        break;
      }
    }
    if (end > start) {
      out = out.slice(0, start) + out.slice(end);
      openRe.lastIndex = start;
    } else {
      break;
    }
  }
  return out;
}

export function sanitizeAmazonHtml(rawHtml) {
  let html = String(rawHtml || '');
  // Remove HTML comments, non-JSON-LD scripts, styles, noscripts, and iframes
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  html = html.replace(
    /<script\b(?![^>]*\btype\s*=\s*["']application\/ld\+json["'])[^>]*>[\s\S]*?<\/script>/gi,
    ''
  );
  html = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  html = html.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '');
  html = html.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '');

  // Strip account / delivery PII containers (nested-tag safe)
  for (const id of [
    'nav-link-accountList',
    'glow-ingress-block',
    'nav-global-location-toaster-script-container',
  ]) {
    html = stripElementById(html, id);
  }

  // Strip tracking attributes and inline event handlers
  html = html.replace(/\s+(?:data-csa-c-[a-z0-9_-]+|data-cel-widget|on[a-z]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  // Clean tracking query parameters on href attributes
  html = html.replace(/(\bhref\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (_m, prefix, dq, sq) => {
    const val = dq ?? sq ?? '';
    const cleaned = stripTrackingParams(val);
    return `${prefix}"${cleaned}"`;
  });

  // Redact any residual email addresses
  html = html.replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[redacted-email]');

  return html.replace(/\n{3,}/g, '\n\n').trim();
}

export function inspectAmazonHtml(html, url) {
  const { profiles } = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));
  const sanitized = sanitizeAmazonHtml(html);
  const doc = parseHtmlDocument(sanitized, url);
  const res = ProfileEngine.extractPage(doc, url, profiles, {
    filterAccessories: false,
  });
  const filtered = ProfileEngine.extractPage(doc, url, profiles, {
    filterAccessories: true,
  });
  const hostname = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return '';
    }
  })();
  return {
    url,
    profileName: res.profile?.name || null,
    pageType: res.profile?.page_type || null,
    count: res.count,
    filteredCount: filtered.count,
    filteredNames: filtered.items.map((it) => it.name),
    warnings: res.warnings,
    items: res.items.map((it) => ({
      name: it.name,
      cleanedName: ProfileEngine.cleanTitle(it.name, hostname, {
        brandHints: it.brandHints,
        publisher: it.publisher,
      }),
      titleVariants: it.titleVariants,
      external_id: it.external_id,
      gtin: it.gtin,
      gtins: it.gtins,
      sku: it.sku,
      publisher: it.publisher,
      is_expansion: it.is_expansion,
      is_bundle: it.is_bundle,
      is_boardgame_category: it.is_boardgame_category,
      is_accessory: Boolean(it.is_accessory),
    })),
  };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--in' && argv[i + 1]) out.inFile = argv[++i];
    else if (arg === '--url' && argv[i + 1]) out.url = argv[++i];
    else if (arg === '--out' && argv[i + 1]) out.outFile = argv[++i];
    else if (arg === '--id' && argv[i + 1]) out.id = argv[++i];
    else if (arg === '--category' && argv[i + 1]) out.category = argv[++i];
    else if (arg === '--append-corpus') out.appendCorpus = true;
  }
  return out;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.inFile || !args.url) {
    console.error(
      'Usage: npm run qa:amazon -- --in <saved-amazon.html> --url <amazon-url> [--out <sanitized.html>] [--append-corpus --id <case-id> --category <pdp_game|search_grid|...>]'
    );
    process.exit(1);
  }
  const rawHtml = readFileSync(resolve(args.inFile), 'utf8');
  const sanitized = sanitizeAmazonHtml(rawHtml);
  const summary = inspectAmazonHtml(sanitized, args.url);

  if (args.outFile) {
    writeFileSync(resolve(args.outFile), sanitized + '\n', 'utf8');
  }

  if (args.appendCorpus) {
    const corpusPath = resolve(ROOT, 'fixtures/amazon-corpus.json');
    const corpus = existsSync(corpusPath)
      ? JSON.parse(readFileSync(corpusPath, 'utf8'))
      : { version: '1.0', cases: [] };
    const hostname = new URL(args.url).hostname.replace(/^www\./i, '').toLowerCase();
    const id = args.id || `${hostname.replace(/\./g, '-')}-${Date.now()}`;
    const first = summary.items[0] || {};
    corpus.cases.push({
      id,
      locale: hostname,
      page_type: summary.pageType || 'product',
      category: args.category || (summary.pageType === 'catalog' ? 'search_grid' : 'pdp_game'),
      url: stripTrackingParams(args.url),
      html: sanitized,
      expected:
        summary.pageType === 'catalog'
          ? {
              profileName: summary.profileName,
              names: summary.filteredNames,
            }
          : {
              profileName: summary.profileName,
              external_id: first.external_id ?? null,
              gtins: first.gtins ?? [],
              sku: first.sku ?? null,
              publisher: first.publisher ?? null,
              ...(first.cleanedName ? { cleanedName: first.cleanedName } : {}),
              is_expansion: Boolean(first.is_expansion),
              is_bundle: Boolean(first.is_bundle),
              is_boardgame_category: first.is_boardgame_category ?? null,
              expectFilteredOut: summary.filteredCount === 0,
            },
    });
    writeFileSync(corpusPath, JSON.stringify(corpus, null, 2) + '\n', 'utf8');
  }

  console.log(JSON.stringify(summary, null, 2));
}
