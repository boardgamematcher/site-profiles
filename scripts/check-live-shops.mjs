#!/usr/bin/env node
/**
 * Live-shop DOM canary for site-profiles (BGM-1418).
 *
 * Loads curated board game shop catalog URLs in headless Chromium and tests
 * each shop's live DOM against its matching profile in profiles.json.
 * Separates bot-blocks / WAF challenges (BLOCKED) from real selector breakages
 * (BROKEN) so alerting stays high-signal.
 *
 * Usage:
 *   node scripts/check-live-shops.mjs [--only <substr>] [--markdown-out <file>] [--json]
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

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

function matchProfile(profiles, url) {
  for (const p of profiles) {
    if (!p.url_pattern) continue;
    try {
      if (new RegExp(p.url_pattern, 'i').test(url)) return p;
    } catch {
      // ignore invalid regex
    }
  }
  return null;
}

const CHALLENGE_RE =
  /just a moment|attention required|verify you are human|cf-browser-verification|captcha|access denied|click the button below to continue shopping|not a robot|robot check|enter the characters you see below/i;

async function checkShop(context, entry, profiles) {
  const profile = matchProfile(profiles, entry.url);
  if (!profile) {
    return {
      ...entry,
      profileName: null,
      catalogBadges: false,
      status: 'BROKEN',
      httpStatus: null,
      cards: 0,
      validItems: 0,
      samples: [],
      detail: 'No profile in profiles.json matched this URL',
    };
  }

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
    const resp = await page.goto(entry.url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    const httpStatus = resp?.status() ?? null;
    const waitSelector = profile.card_selector || profile.selector;
    if (waitSelector) {
      await page.waitForSelector(waitSelector, { timeout: 8000 }).catch(() => {});
    }
    await page.waitForTimeout(1000);

    const title = await page.title().catch(() => '');
    const bodyText = await page.evaluate(() => (document.body?.innerText || '').slice(0, 1000));

    if (
      httpStatus === 202 ||
      httpStatus === 403 ||
      httpStatus === 429 ||
      httpStatus === 503 ||
      CHALLENGE_RE.test(title) ||
      CHALLENGE_RE.test(bodyText)
    ) {
      return {
        ...entry,
        profileName: profile.name,
        catalogBadges: Boolean(profile.catalog_badges),
        status: 'BLOCKED',
        httpStatus,
        cards: 0,
        validItems: 0,
        samples: [],
        detail: `Bot/WAF challenge or HTTP ${httpStatus} (title: "${title.slice(0, 60)}")`,
      };
    }

    if (httpStatus && httpStatus >= 400) {
      return {
        ...entry,
        profileName: profile.name,
        catalogBadges: Boolean(profile.catalog_badges),
        status: 'BROKEN',
        httpStatus,
        cards: 0,
        validItems: 0,
        samples: [],
        detail: `HTTP ${httpStatus}`,
      };
    }

    const metrics = await page.evaluate((p) => {
      const cardSel = p.card_selector;
      const titleSel = p.selector;
      const imgSel = p.image_selector || 'img';
      const cards = cardSel ? [...document.querySelectorAll(cardSel)] : [];
      const titlesOnly = titleSel ? [...document.querySelectorAll(titleSel)] : [];

      const items = [];
      if (cards.length > 0) {
        for (const card of cards) {
          const imgRoot = p.image_in_previous_sibling ? card.previousElementSibling : card;
          const img = imgRoot?.querySelector(imgSel);
          const name = card.querySelector(titleSel)?.textContent?.trim() || '';
          const hasImg = Boolean(
            img &&
              (img.getAttribute('src') ||
                img.getAttribute('data-src') ||
                img.getAttribute('data-lazy-src') ||
                img.getAttribute('srcset'))
          );
          if (name && hasImg) items.push(name);
        }
      } else {
        for (const el of titlesOnly) {
          const name = el.textContent?.trim() || '';
          if (name) items.push(name);
        }
      }

      return {
        cards: cards.length,
        titleMatches: titlesOnly.length,
        validItems: items.length,
        samples: items.slice(0, 3),
      };
    }, profile);

    const minItems = entry.minItems ?? 5;
    let status = metrics.validItems >= minItems ? 'OK' : 'BROKEN';
    if (status === 'BROKEN' && metrics.validItems === 0 && blockedApiResponses.length > 0) {
      status = 'BLOCKED';
    }
    const detail =
      status === 'OK'
        ? `samples: ${metrics.samples.map((s) => `"${s.slice(0, 35)}"`).join(', ')}`
        : status === 'BLOCKED'
          ? `Bot/WAF blocked catalog API (${blockedApiResponses[0]})`
          : `cards=${metrics.cards} (card_selector="${profile.card_selector || ''}"), titles=${metrics.titleMatches} (selector="${profile.selector || ''}"), valid=${metrics.validItems} < ${minItems}`;

    return {
      ...entry,
      profileName: profile.name,
      catalogBadges: Boolean(profile.catalog_badges),
      status,
      httpStatus,
      cards: metrics.cards,
      validItems: metrics.validItems,
      samples: metrics.samples,
      detail,
    };
  } catch (err) {
    return {
      ...entry,
      profileName: profile.name,
      catalogBadges: Boolean(profile.catalog_badges),
      status: 'BLOCKED',
      httpStatus: null,
      cards: 0,
      validItems: 0,
      samples: [],
      detail: `Navigation error: ${err.message.split('\n')[0]}`,
    };
  } finally {
    await page.close();
  }
}

function formatMarkdown(results) {
  const ok = results.filter((r) => r.status === 'OK').length;
  const blocked = results.filter((r) => r.status === 'BLOCKED').length;
  const broken = results.filter((r) => r.status === 'BROKEN').length;

  const lines = [
    `## Live-Shop DOM Canary Report (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`,
    '',
    `**Summary:** ${ok} OK · ${broken} BROKEN · ${blocked} BLOCKED (WAF/timeout) — ${results.length} total`,
    '',
    '| Region | Shop | Badges | Status | HTTP | Cards | Valid | Details |',
    '| --- | --- | --- | --- | --- | ---: | ---: | --- |',
  ];

  for (const r of results) {
    const icon = r.status === 'OK' ? '✅ OK' : r.status === 'BLOCKED' ? '⚠️ BLOCKED' : '❌ BROKEN';
    const badges = r.catalogBadges ? 'yes' : 'extract-only';
    lines.push(
      `| ${r.region} | [${r.name}](${r.url}) | ${badges} | ${icon} | ${r.httpStatus ?? '-'} | ${r.cards} | ${r.validItems} | ${r.detail.replace(/\|/g, '\\|')} |`
    );
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const onlyIdx = args.indexOf('--only');
  const onlyFilter = onlyIdx >= 0 ? (args[onlyIdx + 1] || '').toLowerCase() : null;
  const mdIdx = args.indexOf('--markdown-out');
  const mdOut = mdIdx >= 0 ? args[mdIdx + 1] : null;
  const asJson = args.includes('--json');

  const { profiles } = JSON.parse(readFileSync(join(ROOT, 'profiles.json'), 'utf8'));
  const { shops } = JSON.parse(readFileSync(join(ROOT, 'canary-urls.json'), 'utf8'));
  const selected = onlyFilter
    ? shops.filter(
        (s) =>
          s.name.toLowerCase().includes(onlyFilter) ||
          s.url.toLowerCase().includes(onlyFilter) ||
          s.region.toLowerCase() === onlyFilter
      )
    : shops;

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    locale: 'en-US',
    viewport: { width: 1280, height: 800 },
  });

  const results = [];
  for (const shop of selected) {
    const res = await checkShop(context, shop, profiles);
    results.push(res);
  }

  await browser.close();

  const md = formatMarkdown(results);
  if (mdOut) writeFileSync(mdOut, md, 'utf8');

  if (asJson) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    console.log(md);
  }

  const broken = results.filter((r) => r.status === 'BROKEN');
  if (broken.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
