import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deriveShopIdentity,
  filterCandidates,
  findFixturePath,
  resolveCandidatesWithBgm,
} from '../scripts/check-live-shops.mjs';
import { formatHtmlReport } from '../scripts/render-html-report.mjs';
import ProfileEngine from '../runtime/index.mjs';
import { parseHtmlDocument } from './helpers/html-dom.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

describe('canary BGM matching (in-memory BgmCatalogAdapter)', () => {
  it('filters accessories and resolves across Pass 1, Pass 2 variants, and Pass 3 subtitle search', async () => {
    const profile = {
      name: 'Amazon Search Results',
      domain: 'amazon.com',
      filters: { deduplicate: true },
    };

    const raw = [
      { name: 'Wingspan', bgg_id: 266192, gtin: null },
      { name: 'Asmodee - Azul (it)', bgg_id: null, gtin: null },
      { name: 'Heat: Retail Edition', bgg_id: null, gtin: null },
      { name: 'Cascadia: Landmarks Expansion', bgg_id: null, gtin: null, is_expansion: true },
      { name: 'Dune: Imperium - Promo Pack', bgg_id: null, gtin: null },
      { name: 'Dragon Shield Sleeves Standard', bgg_id: null, gtin: null },
      { name: 'Unknown Indie Prototype', bgg_id: null, gtin: null },
    ];

    const filtered = filterCandidates(raw, profile, 'www.amazon.it');
    assert.equal(filtered.excludedAccessories, 1);
    assert.equal(filtered.candidates.length, 6);
    assert.equal(filtered.candidates.find((c) => c.rawName === 'Cascadia: Landmarks Expansion')?.is_expansion, true);
    assert.equal(filtered.candidates.find((c) => c.rawName === 'Dune: Imperium - Promo Pack')?.is_expansion, true);

    // Fake in-memory BgmCatalogAdapter (zero network)
    const fakeBgmClient = {
      async preview(_sourceUrl, payload) {
        return payload.map((item) => {
          if (item.bgg_id === 266192) return { status: 'matched', slug: 'wingspan' };
          if (item.name === 'Azul') return { status: 'matched', slug: 'azul' };
          return { status: 'unrecognised', slug: null };
        });
      },
      async search(query) {
        if (query === 'Heat') return [{ name: 'Heat', slug: 'heat' }];
        if (query === 'Cascadia') return [{ name: 'Cascadia', slug: 'cascadia' }];
        if (query === 'Dune: Imperium' || query === 'Dune') return [{ name: 'Dune: Imperium', slug: 'dune-imperium' }];
        return [];
      },
    };

    const coverage = await resolveCandidatesWithBgm(filtered.candidates, {
      bgmClient: fakeBgmClient,
      sourceUrl: 'https://www.amazon.it/s?k=board+games',
    });

    assert.equal(coverage.candidate_count, 6);
    assert.equal(coverage.matched_count, 3);
    assert.equal(coverage.discovery_pct, 50);
    assert.deepEqual(coverage.misses, [
      'Cascadia: Landmarks Expansion',
      'Dune: Imperium - Promo Pack',
      'Unknown Indie Prototype',
    ]);
  });
});

describe('Proto A HTML report (--html-out)', () => {
  it('renders a standalone HTML report with KPIs, fixture transparency, and safe JSON/HTML escaping', () => {
    const html = formatHtmlReport({
      ran_at: '2026-12-26T09:00:00.000Z',
      source_commit: 'abcdef1234567890',
      summary: {
        total: 2,
        ok: 1,
        blocked: 1,
        broken: 0,
        candidate_count: 20,
        matched_count: 18,
        overall_discovery_pct: 90,
      },
      entries: [
        {
          shop_slug: 'ludiprix',
          shop_name: 'Ludiprix',
          domain: 'ludiprix.fr',
          region: 'FR',
          is_public: true,
          page_type: 'catalog',
          url: 'https://ludiprix.fr/item/search/?tags=2',
          status: 'OK',
          waf_blocked: false,
          sample_source: 'live',
          candidate_count: 10,
          matched_count: 10,
          excluded_accessories: 0,
          discovery_pct: 100,
          misses: [],
          error_detail: null,
        },
        {
          shop_slug: 'philibert',
          shop_name: 'Philibert <script>alert(1)</script>',
          domain: 'philibertnet.com',
          region: 'FR',
          is_public: true,
          page_type: 'catalog',
          url: 'https://www.philibertnet.com/fr/10808-jeux-de-societe',
          status: 'BLOCKED',
          waf_blocked: true,
          sample_source: 'fixture',
          candidate_count: 10,
          matched_count: 8,
          excluded_accessories: 1,
          discovery_pct: 80,
          misses: ['Unmatched </script><img src=x>'],
          error_detail: 'Bot/WAF challenge (replayed fixture)',
        },
      ],
    });

    assert.ok(html.startsWith('<!doctype html>'));
    assert.ok(html.includes('2026-12-26 09:00 UTC'));
    assert.ok(html.includes('abcdef12'));
    assert.ok(html.includes('data-status="fixture"'));
    assert.ok(!html.includes('</script><img'));
    assert.ok(html.includes('\\u003c/script\\u003e'));
  });
});

describe('WAF fallback fixtures & Amazon Search catalog_badges', () => {
  it('resolves dated HTML fixtures for all WAF-blocked public and priority shops', () => {
    const expectedFixtures = [
      ['philibert', 'catalog'],
      ['ludum', 'catalog'],
      ['gamenerdz', 'catalog'],
      ['chaos-cards', 'catalog'],
      ['playin', 'catalog'],
      ['playin', 'promos'],
      ['spiele-offensive', 'catalog'],
      ['fantasywelt', 'catalog'],
      ['dungeondice', 'promos'],
      ['rebel-pl', 'catalog'],
      ['amazon-fr', 'product'],
      ['amazon-fr', 'catalog'],
    ];
    for (const [slug, pageType] of expectedFixtures) {
      const p = findFixturePath({}, slug, pageType);
      assert.ok(p, `Expected dated fixture for ${slug}-${pageType}`);
      const html = readFileSync(p, 'utf8');
      assert.ok(html.length > 500, `Expected non-empty HTML fixture for ${slug}-${pageType}`);
    }

    // Verify Rebel.pl canary identity resolves directly to rebel-pl-catalog fixture
    const { profiles } = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));
    const { shops } = JSON.parse(readFileSync(resolve(ROOT, 'canary-urls.json'), 'utf8'));
    const rebelEntry = shops.find((s) => s.name === 'Rebel.pl');
    const rebelProfile = ProfileEngine.matchProfile(profiles, rebelEntry.url);
    const { shopSlug } = deriveShopIdentity(rebelEntry, rebelProfile);
    assert.ok(findFixturePath(rebelEntry, shopSlug, rebelEntry.page_type));
  });

  it('enables catalog_badges and public flag on Amazon Search Results', () => {
    const { profiles } = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));
    const amazonSearch = profiles.find((p) => p.name === 'Amazon Search Results');
    assert.ok(amazonSearch, 'Amazon Search Results profile must exist');
    assert.equal(amazonSearch.catalog_badges, true);
    assert.equal(amazonSearch.public, true);
  });

  it('runs ProfileEngine.extractPage against all 12 real HTML fixtures and extracts identifiers & expansion flags', async () => {
    const { profiles } = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));

    const cases = [
      { slug: 'philibert', type: 'catalog', url: 'https://www.philibertnet.com/fr/10808-jeux-de-societe', minCount: 12, checkFirstExternalId: '81887', checkFirstGtin: '03760146645790' },
      { slug: 'ludum', type: 'catalog', url: 'https://www.ludum.fr/12-jeux-de-societe', minCount: 12, checkFirstExternalId: '101' },
      { slug: 'gamenerdz', type: 'catalog', url: 'https://www.gamenerdz.com/board-games', minCount: 12, checkFirstExternalId: 'wingspan' },
      { slug: 'chaos-cards', type: 'catalog', url: 'https://www.chaoscards.co.uk/shop/board-games/all-board-games', minCount: 12, checkFirstExternalId: 'wingspan' },
      { slug: 'playin', type: 'catalog', url: 'https://www.play-in.com/fr/gamme/5/jeux-de-societe/catalogue', minCount: 5, checkExpansion: true },
      { slug: 'playin', type: 'promos', url: 'https://www.play-in.com/fr/offre/53/promotions', minCount: 5, checkExpansion: true },
      { slug: 'spiele-offensive', type: 'catalog', url: 'https://www.spiele-offensive.de/index.php?cmd=neuheiten', minCount: 5, checkExpansion: true },
      { slug: 'fantasywelt', type: 'catalog', url: 'https://www.fantasywelt.de/Brettspiele', minCount: 5 },
      { slug: 'dungeondice', type: 'promos', url: 'https://www.dungeondice.it/366-offerte-a-tempo?disponibilita=disponibile-subito', minCount: 5, checkExpansion: true },
      { slug: 'rebel-pl', type: 'catalog', url: 'https://www.rebel.pl/gry-planszowe/', minCount: 5, checkExpansion: true },
      { slug: 'amazon-fr', type: 'catalog', url: 'https://www.amazon.fr/s?k=wingspan', minCount: 5, checkExpansion: true },
    ];

    for (const c of cases) {
      const fixturePath = findFixturePath({}, c.slug, c.type);
      assert.ok(fixturePath, `Missing fixture ${c.slug}-${c.type}`);
      const doc = parseHtmlDocument(readFileSync(fixturePath, 'utf8'), c.url);
      const res = ProfileEngine.extractPage(doc, c.url, profiles);
      assert.ok(res.count >= c.minCount, `${c.slug}-${c.type}: expected >= ${c.minCount} items, got ${res.count}`);
      assert.ok(res.items.every((it) => Boolean(it.external_id)), `${c.slug}-${c.type}: every item must have external_id`);
      if (c.checkFirstExternalId) {
        assert.equal(res.items[0].external_id, c.checkFirstExternalId);
      }
      if (c.checkFirstGtin) {
        assert.equal(res.items[0].gtin, c.checkFirstGtin);
        assert.deepEqual(res.items[0].gtins, [c.checkFirstGtin]);
      }
      if (c.checkExpansion) {
        assert.ok(res.items.some((it) => it.is_expansion === true), `${c.slug}-${c.type}: expected at least one is_expansion=true item`);
      }
    }

    // Amazon /dp/ PDP fixture: multi-identifiers (gtins[] incl. EAN + ISBN-13, external_id, sku, publisher, is_expansion)
    const amzDpPath = findFixturePath({}, 'amazon-fr', 'product');
    assert.ok(amzDpPath, 'Missing amazon-fr-product fixture');
    const amzDpUrl = 'https://www.amazon.fr/dp/B07FCLL8JB';
    const amzDpDoc = parseHtmlDocument(readFileSync(amzDpPath, 'utf8'), amzDpUrl);
    const amzDpRes = ProfileEngine.extractPage(amzDpDoc, amzDpUrl, profiles);
    assert.equal(amzDpRes.count, 1);
    assert.equal(amzDpRes.items[0].external_id, 'B07FCLL8JB');
    assert.deepEqual(amzDpRes.items[0].gtins, ['00826956610106', '09782378961237']);
    assert.equal(amzDpRes.items[0].gtin, '00826956610106');
    assert.equal(amzDpRes.items[0].sku, 'NMG60010FR');
    assert.equal(amzDpRes.items[0].publisher, 'Plan B Games');
    assert.equal(amzDpRes.items[0].is_expansion, false);

    // Ensure expansions from fixtures are never substituted to base game in Pass 3
    const ddPath = findFixturePath({}, 'dungeondice', 'promos');
    const ddUrl = 'https://www.dungeondice.it/366-offerte-a-tempo?disponibilita=disponibile-subito';
    const ddRes = ProfileEngine.extractPage(parseHtmlDocument(readFileSync(ddPath, 'utf8'), ddUrl), ddUrl, profiles, {
      filterAccessories: false,
    });
    const ddFiltered = filterCandidates(ddRes.items, ddRes.profile, 'www.dungeondice.it');
    const searchQueries = [];
    const noHitClient = {
      async preview(_u, payload) {
        return payload.map(() => ({ status: 'unrecognised', slug: null }));
      },
      async search(q) {
        searchQueries.push(q);
        return [{ name: q, slug: q.toLowerCase() }];
      },
    };
    await resolveCandidatesWithBgm(ddFiltered.candidates, { bgmClient: noHitClient, sourceUrl: ddUrl });
    const expansionTitles = ddFiltered.candidates.filter((c) => c.is_expansion).map((c) => c.cleanedName);
    assert.ok(expansionTitles.length > 0);
    for (const expTitle of expansionTitles) {
      const prefix = expTitle.split(/\s*[:\-–—|]\s*/)[0].trim();
      assert.ok(!searchQueries.includes(prefix), `Expansion "${expTitle}" must NOT trigger Pass 3 truncation search for "${prefix}"`);
    }
  });
});
