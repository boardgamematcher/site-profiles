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
 *     [--markdown-out <file>] [--json-out <file>] [--json]
 *     [--bgm-api <url>] [--pdp-limit <N>]
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const DEFAULT_BGM_API = process.env.BGM_API_URL || 'https://boardgamematcher.com';
const DEFAULT_PDP_LIMIT = 10;
const MAX_MISSES_PER_PAGE = 25;
const PREVIEW_BATCH_SIZE = 100;
const BGM_USER_AGENT = 'BGM-SiteProfiles-Canary/1.0';
const BGM_MIN_INTERVAL_MS = 650;
const BGM_WINDOW_10S_MS = 10_500;
const BGM_MAX_PER_10S = 14;
const BGM_WINDOW_60S_MS = 60_500;
const BGM_MAX_PER_60S = 50;
const BGM_MAX_RETRIES = 4;

const CHALLENGE_RE =
  /just a moment|attention required|verify you are human|cf-browser-verification|captcha|access denied|click the button below to continue shopping|not a robot|robot check|enter the characters you see below|schaltfl[äa]che unten.*einkauf fortzufahren|geben sie die zeichen ein.*unten sehen|kein roboter|bouton ci-dessous.*continuer vos achats|saisissez les caract[èe]res.*ci-dessous|pas un robot|pulsante qui sotto.*continuare a fare acquisti|inserisci i caratteri.*qui sotto|non sei un robot|przycisk poni[żz]ej.*kontynuowa[ćc] zakupy|wpisz znaki.*poni[żz]ej|nie jeste[śs] robotem|bot[óo]n de abajo.*continuar comprando|introduce los caracteres.*abajo|no eres un robot/i;

// Retail accessory / non-game filters aligned with bgm-companion-extension/src/lib/normalize.js
const RETAIL_ACCESSORY_RE =
  /\b(?:sleeves?|protege[ -]cartes?|boosters?|deck box|play[ -]?mat|acrylic standees pack|premium first player token|tapis de jeu|boite de rangement|(?:insert|rangement) (?:[\w-]+ )?compatible|rangement pour boite|supply set|trial deck|starter deck|deck de demarrage|figurine pop)\b/;
const RETAIL_CASES_AND_COMPONENTS_RE =
  /\b(?:accessory pack|deck case|deluxe upgrade|dice (?:trays?|cups?|towers?|sets?)|token (?:silos?|trays?|box(?:es)?)|board game (?:backpack|shoulder bag|organizer)|spielmatten?|kartenhullen|sortier(?:kasten|einsatz)|aufbewahrungsbox|ersatz(?:block|teile)|stickerpack|wurfel(?:turm|tablett|becher))\b/;
const RETAIL_PL_IT_TCG_ACCESSORY_RE =
  /\b(?:koszulki (?:na karty|ochronne)|wyprask[ai]|insert (?:do |dla |kompatybiln\w*)|organizer do gry|segregator(?:y)? na karty|pude[lł]k[oa] na karty|mata do gry|zestaw kosci|kosci do gry|(?:znaczniki|zetony) akrylowe|bustine (?:protettive|(?:per )?carte)|inserto (?:per |compatibile)|tappetino (?:da gioco|neoprene)|portamazzo|portadadi|raccoglitore (?:per )?carte|set di dadi|(?:torre|vassoio) lanciadadi|segnalini (?:in legno|acrilici)|elite trainer box|pokebox|tripack|coffret dresseur|deck de structure|structure deck|carte a l[' ]unite|single cards?)\b/;
const RETAIL_NON_GAME_RE = /^(?:puzzles?|livres?)\b|\b\d+\s*(?:pieces|pcs)\b/;
const TCG_CARD_CODE_RE = /^[a-z0-9]+\/[a-z0-9]+-[a-z]*\d+[a-z]*\b/;

const AMAZON_FR_ACCESSORY_RE =
  /\b(?:tapis (?:multijeux|(?:de )?jeux?|de cartes)|bloc de score|porte[ -]cartes a jouer|accessoires? (?:de jeux?|et protection|et fournitures)|sac (?:a dos )?jeux? de societe|kit de jeu de societe|rehausseur de cartes|plateau de cartes a jouer|etui a des|des? vierges?|jetons numerotes|pochettes zippees|distributeur de cartes|support a cartes|pions dada)\b/;
const AMAZON_ACCESSORY_RE =
  /\b(?:pochettes? de protection|play[ -]mats?|cartes? de remplacement|accessoires? pour|housses? de rangement|metal coins upgrade pack|puzzle (?:board|table)|(?:mahjong|battle|chipping) mat|token (?:keep|holder)|card (?:shuffler|tray|storage box)|board game (?:carrying bag|bag|storage bowls)|t-shirt|spielkartenstander|(?:spiel)?kartenhalter|brettspiel (?:rucksack|zubehor)|brettspielbander|brettspielmarken|puzzle sortier\w*|wurfel(?:matte|bretter|teller)|spielfiguren fur brettspiele|metallmunzen fur brettspiele|ratselbuch|spielbuch)\b/;
const AMAZON_IMPRINT_RE =
  /^(?:Catch Up Games|Lucky Egg|Unstable Games|Educational Insights|Stonemaier Games|USAopoly|Spin Master Games|Dynamite Games|Big Potato|ATM Gaming|ThinkFun|Hasbro(?!\s+(?:Gaming|Games)\b)|Jumbo(?!\s+Spiele\b)|Gigamic|Iello|Days of Wonder|Repos Production|Libellud|Space Cowboys|Game Factory|Piatnik|Pegasus Spiele|NSV)(?:\s*[-–—|:,]\s*|\s+)(?:\d{4,}[a-z]?(?:\s*[-–—|:]\s*|\s+))?/i;
const AMAZON_BLURB_RE =
  /(?:\s*[,;|]\s*|\s+[-–—]\s+|\s+I\s+)(?:version fran[çc]aise\s*\||jeu(?:x)? (?:de soci[ée]t[ée]|de cartes|de plateau|de strat[ée]gie|de dessin|[àa] identit[ée] secr[èe]te|d['’]ambiance)|[àa] partir de \d+ ans|nominiert zum spiel des jahres|familien quizspiel|aktionsspiel|der spieleklassiker|das (?:\p{L}+ )?(?:partyspiel|familienspiel|kartenspiel|strategiespiel)|a trivia game)(?!\p{L})/iu;
const AMAZON_GAME_TYPE_RE =
  /\s+(?:(?:party classic |classic |party |(?:mosaic tile-placement )?strategy )?board game|(?:fast family )?card game|kinderspiel|ratespiel|rasantes kartenspiel|jeu de cartes (?:science-fiction|tactique)|jeu de soci[ée]t[ée])(?=\s*(?:$|[,;|]|for\b|f[uü]r\b|pour\b|avec\b|with classic characters\b|family and kids\b|\d+\s*[-–]\s*\d+\s+joueurs\b))/i;

const CATALOG_PUBLISHER_RE =
  /^(?:Official\s+)?(?:Blackrock Games|Blue Orange|Mattel Games|Kosmos|Jumbo Spiele(?: Original)?|Schmidt Spiele(?:\s+\d{4,})?|CGE|Czech Games Edition|Asmodee|CMYK|Hasbro (?:Gaming|Games)|Ravensburger(?:\s+(?:Gesellschaftsspiel|Brettspiel|Kartenspiel))?(?:\s+\d{4,})?)(?:\s*[,|:]\s*|\s*[-–—]\s+|\s+)/i;
const CATALOG_NOTE_RE =
  /\s+(?:[-–—|]\s*|[[(]\s*)?(?:en stock|rupture de stock|pr[ée]commande|hors stock|pre[- ]?order|see price in cart|deutsche version|version fran[çc]aise|version anglaise|english version|german edition)[)\]]?$|\s+[[(](?:fr|en|de|vf|vo|englisch|deutsch|fran[çc]ais|it|pl|es)[)\]]$/i;
const CATALOG_MARKETING_RE =
  /\s*(?:[,;]|\s[-–—|])\s*(?:(?:board games?|party games?|family games?|familienspiel|gesellschaftsspiel|brettspiel|kartenspiel|partyspiel|w[uü]rfelspiel|silvesterspiel|schnelles partyspiel|digital die)\b|(?:award[- ]winning|preisgekr[oö]nt\p{L}*|(?:nomm[ée]|recommand[ée]) (?:à l['’]|au\s+)\p{L}+|spiel des jahres|d[eè]s \d+ ans|a mind reading|vibrant color guessing)\b).*$/iu;
const CATALOG_GAME_DESCRIPTOR_RE =
  /(?:\s+|\s*,\s*)(?:(?:classic )?board game|game(?=\s*\|)|(?:interaktives quizshow-)?brettspiel|karten-?spiel|w[uü]rfelspiel|strategiespiel|gesellschaftsspiel)(?=\s*(?:$|[,;|]|\([^)]*\)\s*(?:$|[-–—,;|])|[-–—]\s|for\b|f[uü]r\b|ages?\b|ab\b|aus der\b|in (?:der|einer|dose)\b|mit\b|\d+\b|:\s*(?:#\d+|award[- ]winning|gleich gedacht)\b)).*$/i;
const CATALOG_PLAYERS_RE =
  /(?:\s*[,;|]\s*|\s+)(?:(?:for|f[uü]r|pour)\s+)?\d+(?:\s*(?:[-–—]|to|bis|[àa])\s*\d+)?\+?\s+(?:players?|spieler|joueurs?)\s*$/i;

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

function extractHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function deriveShopIdentity(entry, profile) {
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

function foldForFilter(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeExactTitle(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanAmazonTitle(name) {
  const title = name
    .replace(AMAZON_IMPRINT_RE, '')
    .replace(/\s+by\s+\p{Lu}\p{L}+\s+\p{Lu}\p{L}+$/u, '')
    .replace(/\s+spiel(?=,\s*partyspiel\b)/i, '')
    .replace(/\s+I\s+kompetitives kommunikations-spiel$/i, '')
    .replace(/,\s*c-rahmenlos$/i, '')
    .replace(/\s+[-–—]\s+(?:Kosmos|Unexpected Games)(?=$|\s+[-–—]\s+jeu de )/i, '');
  const suffix = title.search(AMAZON_BLURB_RE);
  const type = title.search(AMAZON_GAME_TYPE_RE);
  const cut = Math.min(...[suffix, type].filter((i) => i > 0));
  if (!Number.isFinite(cut)) return title;
  if (
    /(?<!\p{L})(?:expansion|extension|erweiterung|[ée]dition|ausgabe|deluxe|collector|bundle|pack)\b/iu.test(
      title.slice(cut)
    )
  ) {
    return title;
  }
  return title
    .slice(0, cut)
    .replace(/\s+[-–—:|]$/, '')
    .trim();
}

function cleanRetailTitle(rawTitle, hostname) {
  const product = String(rawTitle || '')
    .trim()
    .replace(/\s+\(eco[- ]sleeve\)$/i, '');
  if (!product) return null;

  const name = /(?:^|\.)parkage\.com$/i.test(hostname)
    ? product
        .replace(
          /\s+(?:[-–—]\s*|[[(]\s*)?(?:en stock|rupture de stock|precommande|précommande|hors stock|retour pr[ée]vu en [\p{L}]+ \d{4})[)\]]?$/iu,
          ''
        )
        .replace(/\s+[-–—]\s+nomm[ée] pour l['’]as d['’]or(?: expert)? \d{4}$/i, '')
        .replace(/^PKGamePack\s+(.+?)(?:\s+\(jeux?\b[^()]*\))?$/i, '$1')
        .trim()
    : product;

  const folded = foldForFilter(name);
  if (
    RETAIL_ACCESSORY_RE.test(folded) ||
    RETAIL_CASES_AND_COMPONENTS_RE.test(folded) ||
    RETAIL_PL_IT_TCG_ACCESSORY_RE.test(folded) ||
    RETAIL_NON_GAME_RE.test(folded) ||
    TCG_CARD_CODE_RE.test(folded)
  ) {
    return null;
  }

  if (
    /^(?:www\.)?amazon\.(?:com|fr|de|co\.uk|es|it|nl|se|pl|ca|com\.au|co\.jp|be|at|com\.mx|com\.br)$/i.test(
      hostname
    )
  ) {
    if (AMAZON_ACCESSORY_RE.test(folded) || AMAZON_FR_ACCESSORY_RE.test(folded)) return null;
    return cleanAmazonTitle(name);
  }
  return name;
}

function buildTitleVariants(title) {
  let withoutNotes = String(title || '').trim();
  while (CATALOG_NOTE_RE.test(withoutNotes)) {
    withoutNotes = withoutNotes.replace(CATALOG_NOTE_RE, '').trim();
  }
  const withoutPublisher = withoutNotes.replace(CATALOG_PUBLISHER_RE, '').trim();
  const withoutMarketing = withoutPublisher
    .replace(/[™®]/g, '')
    .replace(CATALOG_MARKETING_RE, '')
    .replace(CATALOG_GAME_DESCRIPTOR_RE, '')
    .replace(/[,;]\s*ab \d+ jahren?\b.*$/i, '')
    .replace(CATALOG_PLAYERS_RE, '')
    .replace(/^(.+?) Game$/i, /^Official Hasbro Games\b/i.test(withoutNotes) ? '$1' : '$&')
    .trim();
  const withoutExpansion = /\S\s*[：:]\s+\S|\S\s+[-–—|]\s+\S/.test(withoutMarketing)
    ? withoutMarketing.replace(/(?:\s+[-–—|])?\s+(?:expansion|erweiterung)\s*$/i, '').trim()
    : withoutMarketing;
  return [...new Set([withoutNotes, withoutPublisher, withoutMarketing, withoutExpansion].filter(Boolean))];
}

function applyProfileNameCleanup(name, profile) {
  let out = String(name || '');
  if (profile?.filters?.trim !== false) out = out.trim();
  const cleanup = profile?.name_cleanup;
  if (cleanup?.strip_prefix_pattern) {
    try {
      out = out.replace(new RegExp(cleanup.strip_prefix_pattern, 'i'), '');
    } catch {
      // ignore invalid regex
    }
  }
  if (cleanup?.strip_suffix_pattern) {
    try {
      out = out.replace(new RegExp(cleanup.strip_suffix_pattern, 'i'), '');
    } catch {
      // ignore invalid regex
    }
  }
  return out.trim();
}

function filterCandidates(rawCandidates, profile, hostname) {
  const excludeRes = (profile?.filters?.exclude || [])
    .map((pat) => {
      try {
        return new RegExp(pat, 'i');
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  const includeRes = Array.isArray(profile?.filters?.include)
    ? profile.filters.include
        .map((pat) => {
          try {
            return new RegExp(pat, 'i');
          } catch {
            return null;
          }
        })
        .filter(Boolean)
    : null;
  const dedup = profile?.filters?.deduplicate !== false;

  const seen = new Set();
  const kept = [];
  let excludedAccessories = 0;

  for (const item of rawCandidates) {
    const cleaned = applyProfileNameCleanup(item.name, profile);
    if (!cleaned) continue;

    if (includeRes && !includeRes.some((re) => re.test(cleaned))) {
      excludedAccessories += 1;
      continue;
    }
    if (excludeRes.some((re) => re.test(cleaned))) {
      excludedAccessories += 1;
      continue;
    }

    const retailClean = cleanRetailTitle(cleaned, hostname);
    if (!retailClean) {
      excludedAccessories += 1;
      continue;
    }

    const key = dedup
      ? item.bgg_id
        ? `bgg:${item.bgg_id}`
        : item.gtin
          ? `gtin:${item.gtin}`
          : normalizeExactTitle(retailClean)
      : null;
    if (dedup && key && seen.has(key)) continue;
    if (dedup && key) seen.add(key);

    kept.push({
      rawName: cleaned,
      cleanedName: retailClean,
      bgg_id: item.bgg_id ?? null,
      gtin: item.gtin ?? null,
    });
  }

  return { candidates: kept, excludedAccessories };
}

function findFixturePath(entry, shopSlug, pageType) {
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

async function extractDomFromPage(page, profile, pageType, pageUrl) {
  return page.evaluate(
    ({ p, type, url }) => {
      function parseBggIdFromHref(href) {
        if (!href) return null;
        const m = String(href).match(/boardgamegeek\.com\/boardgame\/(\d+)/i);
        return m ? Number(m[1]) : null;
      }

      function normalizeGtin14(raw) {
        const digits = String(raw || '').replace(/\D+/g, '');
        if (digits.length === 8 || digits.length === 12 || digits.length === 13 || digits.length === 14) {
          return digits.padStart(14, '0');
        }
        return null;
      }

      function extractJsonLdProduct() {
        const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')];
        const stack = [];
        for (const s of scripts) {
          try {
            const parsed = JSON.parse(s.textContent || '');
            if (Array.isArray(parsed)) stack.push(...parsed);
            else if (parsed) stack.push(parsed);
          } catch {
            // ignore malformed JSON-LD
          }
        }
        while (stack.length > 0) {
          const node = stack.shift();
          if (!node || typeof node !== 'object') continue;
          if (Array.isArray(node['@graph'])) stack.push(...node['@graph']);
          const nodeType = node['@type'];
          const isProduct =
            nodeType === 'Product' ||
            (Array.isArray(nodeType) && nodeType.includes('Product'));
          if (isProduct) {
            const gtin =
              normalizeGtin14(node.gtin14) ||
              normalizeGtin14(node.gtin13) ||
              normalizeGtin14(node.gtin12) ||
              normalizeGtin14(node.gtin8) ||
              normalizeGtin14(node.gtin) ||
              normalizeGtin14(node.ean);
            return {
              name: typeof node.name === 'string' ? node.name.trim() : '',
              gtin,
            };
          }
        }
        return { name: '', gtin: null };
      }

      function extractFallbackTitle(fallbacks) {
        for (const fb of fallbacks || []) {
          if (typeof fb === 'string') {
            const text = document.querySelector(fb)?.textContent?.trim();
            if (text) return text;
          } else if (fb && typeof fb === 'object') {
            if (fb.type === 'json_ld') {
              const ld = extractJsonLdProduct();
              if (ld.name) return ld.name;
            } else if (fb.type === 'meta' && fb.selector) {
              const el = document.querySelector(fb.selector);
              let val = el?.getAttribute(fb.attr || 'content')?.trim() || '';
              if (val && fb.strip_prefix_pattern) {
                try {
                  val = val.replace(new RegExp(fb.strip_prefix_pattern, fb.flags || 'i'), '');
                } catch {}
              }
              if (val && fb.strip_suffix_pattern) {
                try {
                  val = val.replace(new RegExp(fb.strip_suffix_pattern, fb.flags || 'i'), '');
                } catch {}
              }
              if (val.trim()) return val.trim();
            } else if (fb.selector) {
              const text = document.querySelector(fb.selector)?.textContent?.trim();
              if (text) return text;
            }
          }
        }
        return '';
      }

      const cardSel = p.card_selector;
      const titleSel = p.selector;
      const imgSel = p.image_selector || 'img';
      const bggSel = p.bgg_id_selector || p.product_overlay?.bgg_link_selector || null;

      if (type === 'product') {
        const ld = extractJsonLdProduct();
        let name = '';
        if (p.primary_selector) {
          name = document.querySelector(p.primary_selector)?.textContent?.trim() || '';
        }
        if (!name && titleSel) {
          name = document.querySelector(titleSel)?.textContent?.trim() || '';
        }
        if (!name && p.product_overlay?.title_fallbacks) {
          name = extractFallbackTitle(p.product_overlay.title_fallbacks);
        }
        const bggHref = bggSel ? document.querySelector(bggSel)?.getAttribute('href') : null;
        const bggId = parseBggIdFromHref(bggHref);
        const cards = cardSel ? document.querySelectorAll(cardSel).length : 0;
        const items = name ? [{ name, bgg_id: bggId, gtin: ld.gtin }] : [];
        return {
          cards,
          titleMatches: name ? 1 : 0,
          validItems: items.length,
          items,
          samples: items.slice(0, 3).map((i) => i.name),
          links: [],
        };
      }

      const cards = cardSel ? [...document.querySelectorAll(cardSel)] : [];
      const titlesOnly = titleSel ? [...document.querySelectorAll(titleSel)] : [];
      const items = [];
      const linkSet = new Set();

      function recordHref(el) {
        if (!el) return;
        const a = el.matches?.('a[href]') ? el : el.querySelector?.('a[href]');
        const href = a?.getAttribute('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
        try {
          linkSet.add(new URL(href, url || document.baseURI).href);
        } catch {
          // ignore malformed URL
        }
      }

      if (cards.length > 0) {
        for (const card of cards) {
          const imgRoot = p.image_in_previous_sibling ? card.previousElementSibling : card;
          const img = imgRoot?.querySelector(imgSel);
          const titleEl = titleSel ? card.querySelector(titleSel) : null;
          const name = titleEl?.textContent?.trim() || '';
          const hasImg = Boolean(
            img &&
              (img.getAttribute('src') ||
                img.getAttribute('data-src') ||
                img.getAttribute('data-lazy-src') ||
                img.getAttribute('srcset'))
          );
          if (name && hasImg) {
            const bggHref = bggSel ? card.querySelector(bggSel)?.getAttribute('href') : null;
            items.push({ name, bgg_id: parseBggIdFromHref(bggHref), gtin: null });
            recordHref(titleEl);
            recordHref(card);
          }
        }
      } else {
        for (const el of titlesOnly) {
          const name = el.textContent?.trim() || '';
          if (name) {
            items.push({ name, bgg_id: null, gtin: null });
            recordHref(el);
          }
        }
      }

      // Also scan page anchors as fallback for PDP link harvesting
      if (linkSet.size < 25) {
        for (const a of document.querySelectorAll('a[href]')) {
          recordHref(a);
          if (linkSet.size >= 150) break;
        }
      }

      return {
        cards: cards.length,
        titleMatches: titlesOnly.length,
        validItems: items.length,
        items,
        samples: items.slice(0, 3).map((i) => i.name),
        links: [...linkSet],
      };
    },
    { p: profile, type: pageType, url: pageUrl }
  );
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
 * Rate-paced, retry-capable client for BGM API calls.
 * Stays under Cloudflare's 20 req/10s edge limit and the origin's 60 req/60s burst limit,
 * deduplicates Pass 3 search queries across shops, and backs off on HTTP 429 / 5xx.
 */
function createBgmClient(bgmApi) {
  const baseUrl = bgmApi.replace(/\/+$/, '');
  const timestamps = [];
  const searchCache = new Map();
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
    async preview(sourceUrl, items) {
      const data = await fetchJsonWithRetry('/api/extract/preview', {
        method: 'POST',
        body: { url: sourceUrl || '', games: items },
        timeoutMs: 30_000,
      });
      return Array.isArray(data?.games) ? data.games : [];
    },
    async search(query) {
      const cacheKey = query.trim().toLowerCase();
      if (searchCache.has(cacheKey)) {
        return searchCache.get(cacheKey);
      }
      const data = await fetchJsonWithRetry(`/api/games/search?q=${encodeURIComponent(query)}`, {
        method: 'GET',
        timeoutMs: 10_000,
      });
      const games = Array.isArray(data?.games) ? data.games : [];
      searchCache.set(cacheKey, games);
      return games;
    },
  };
}

async function resolveCandidatesWithBgm(candidates, { bgmApi, bgmClient, sourceUrl }) {
  if (!candidates || candidates.length === 0) {
    return {
      candidate_count: 0,
      matched_count: 0,
      discovery_pct: null,
      misses: [],
    };
  }

  const client = bgmClient || createBgmClient(bgmApi);
  const matchedFlags = new Array(candidates.length).fill(false);

  // Pass 1: batch POST /api/extract/preview with bgg_id, gtin, and cleanedName
  for (let start = 0; start < candidates.length; start += PREVIEW_BATCH_SIZE) {
    const slice = candidates.slice(start, start + PREVIEW_BATCH_SIZE);
    const payload = slice.map((c) => ({
      name: c.cleanedName,
      ...(c.bgg_id ? { bgg_id: c.bgg_id } : {}),
      ...(c.gtin ? { gtin: c.gtin } : {}),
    }));
    const results = await client.preview(sourceUrl, payload);
    for (let i = 0; i < slice.length; i += 1) {
      const r = results[i];
      if (r && r.status !== 'unrecognised' && r.slug) {
        matchedFlags[start + i] = true;
      }
    }
  }

  // Pass 2: retry unmatched titles with cleaned catalog variants (publisher/language/blurb stripped)
  const retryEntries = [];
  for (let i = 0; i < candidates.length; i += 1) {
    if (matchedFlags[i]) continue;
    const variants = buildTitleVariants(candidates[i].cleanedName).filter(
      (v) => v !== candidates[i].cleanedName
    );
    if (variants.length > 0) {
      retryEntries.push({ idx: i, name: variants[variants.length - 1] });
    }
  }

  for (let start = 0; start < retryEntries.length; start += PREVIEW_BATCH_SIZE) {
    const slice = retryEntries.slice(start, start + PREVIEW_BATCH_SIZE);
    const results = await client.preview(
      sourceUrl,
      slice.map((r) => ({ name: r.name }))
    );
    for (let i = 0; i < slice.length; i += 1) {
      const r = results[i];
      if (r && r.status !== 'unrecognised' && r.slug) {
        matchedFlags[slice[i].idx] = true;
      }
    }
  }

  // Pass 3: fallback GET /api/games/search for remaining misses that have a subtitle separator
  const searchTargets = [];
  for (let i = 0; i < candidates.length; i += 1) {
    if (matchedFlags[i]) continue;
    const base = buildTitleVariants(candidates[i].cleanedName).pop() || candidates[i].cleanedName;
    const sepMatch = base.match(/^(.{3,}?)(?:\s*:\s+|\s+[-–—|]\s+)/);
    if (sepMatch && sepMatch[1].trim().length >= 3) {
      searchTargets.push({ idx: i, query: sepMatch[1].trim() });
    }
  }

  for (const { idx, query } of searchTargets) {
    try {
      const games = await client.search(query);
      const wanted = normalizeExactTitle(query);
      const hit = games.some(
        (g) =>
          normalizeExactTitle(g.name) === wanted ||
          (g.matched_name && normalizeExactTitle(g.matched_name) === wanted)
      );
      if (hit) matchedFlags[idx] = true;
    } catch {
      // ignore transient search error after retries
    }
  }

  const matchedCount = matchedFlags.filter(Boolean).length;
  const candidateCount = candidates.length;
  const misses = [];
  const seenMisses = new Set();
  for (let i = 0; i < candidates.length; i += 1) {
    if (matchedFlags[i]) continue;
    const title = candidates[i].rawName;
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

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
