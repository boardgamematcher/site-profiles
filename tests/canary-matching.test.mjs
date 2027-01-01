import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createBgmClient,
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

describe('canary BGM matching (POST /api/companion/resolve)', () => {
  it('filters accessories/bundles/non-game items and resolves via POST /api/companion/resolve', async () => {
    const profile = {
      name: 'Amazon Search Results',
      domain: 'amazon.com',
      filters: { deduplicate: true },
    };

    const raw = [
      { name: 'Wingspan', bgg_id: 266192, gtin: null },
      { name: 'Asmodee - Azul (it)', bgg_id: null, gtin: null, publisher: 'Asmodee' },
      { name: 'Studio H - Orichalque', bgg_id: null, gtin: null, publisher: 'Studio H' },
      {
        name: 'Distributeur X - Splendor',
        bgg_id: null,
        gtin: null,
        publisher: 'Space Cowboys',
        brandHints: ['Distributeur X', 'Space Cowboys'],
      },
      { name: 'Cascadia: Landmarks Expansion', bgg_id: null, gtin: null, is_expansion: true },
      { name: 'Dune: Imperium - Promo Pack', bgg_id: null, gtin: null },
      { name: 'Dragon Shield Sleeves Standard', bgg_id: null, gtin: null },
      { name: 'Catan + Extension 5-6', bgg_id: null, gtin: null, is_bundle: true },
      { name: 'Dune (Roman)', bgg_id: null, gtin: null, is_boardgame_category: false },
      { name: 'Unknown Indie Prototype', bgg_id: null, gtin: null },
    ];

    const filtered = filterCandidates(raw, profile, 'www.amazon.it');
    assert.equal(filtered.excludedAccessories, 3);
    assert.equal(filtered.candidates.length, 7);
    assert.equal(filtered.candidates.find((c) => c.rawName === 'Distributeur X - Splendor')?.cleanedName, 'Splendor');
    assert.equal(filtered.candidates.find((c) => c.rawName === 'Cascadia: Landmarks Expansion')?.is_expansion, true);
    assert.equal(filtered.candidates.find((c) => c.rawName === 'Dune: Imperium - Promo Pack')?.is_expansion, true);

    const resolveCalls = [];
    const fakeBgmClient = {
      async resolve(items, opts) {
        resolveCalls.push({ items, opts });
        return items.map((item) => {
          if (item.bgg_id === 266192) return { matched: true, slug: 'wingspan', resolved_by: 'bgg_id' };
          if (item.name === 'Azul') return { matched: true, slug: 'azul', resolved_by: 'title_exact' };
          if (item.name === 'Orichalque') return { matched: true, slug: 'orichalque', resolved_by: 'title_exact' };
          return { matched: false, slug: null, resolved_by: 'miss' };
        });
      },
    };

    const coverage = await resolveCandidatesWithBgm(filtered.candidates, {
      bgmClient: fakeBgmClient,
      sourceUrl: 'https://www.amazon.it/s?k=board+games',
      shopDomain: 'amazon.it',
      pageType: 'catalog',
    });

    assert.ok(resolveCalls.length >= 1);
    assert.equal(resolveCalls[0].opts.shopDomain, 'amazon.it');
    assert.equal(resolveCalls[0].opts.pageType, 'catalog');
    const studioHPass1 = resolveCalls[0].items.find((i) => i.name.includes('Orichalque'));
    assert.ok(Array.isArray(studioHPass1?.title_variants));
    assert.ok(studioHPass1.title_variants.includes('Orichalque'));

    assert.equal(coverage.candidate_count, 7);
    assert.equal(coverage.matched_count, 3);
    assert.equal(coverage.discovery_pct, 42.9);
    assert.deepEqual(coverage.misses, [
      'Distributeur X - Splendor',
      'Cascadia: Landmarks Expansion',
      'Dune: Imperium - Promo Pack',
      'Unknown Indie Prototype',
    ]);
  });

  it('createBgmClient posts batches <= 60 to /api/companion/resolve', async () => {
    const fetchCalls = [];
    const server = createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        fetchCalls.push({ url: req.url, method: req.method, body });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            items: body.items.map((_it, idx) => ({
              matched: idx === 0,
              slug: idx === 0 ? 'wingspan' : null,
              resolved_by: idx === 0 ? 'title_exact' : 'miss',
            })),
          })
        );
      });
    });

    await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
    const { port } = server.address();
    try {
      const client = createBgmClient(`http://127.0.0.1:${port}`);
      const items = Array.from({ length: 65 }, (_, i) => ({ name: `Game ${i}`, is_expansion: false }));
      const results = await client.resolve(items, { shopDomain: 'amazon.fr', pageType: 'catalog' });
      assert.equal(results.length, 65);
      assert.equal(fetchCalls.length, 2);
      assert.equal(fetchCalls[0].url, '/api/companion/resolve');
      assert.equal(fetchCalls[0].method, 'POST');
      assert.equal(fetchCalls[0].body.shop_domain, 'amazon.fr');
      assert.equal(fetchCalls[0].body.page_type, 'catalog');
      assert.equal(fetchCalls[0].body.items.length, 60);
      assert.equal(fetchCalls[1].body.items.length, 5);
    } finally {
      await new Promise((resolveClose) => server.close(resolveClose));
    }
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
      ['zatu-games', 'catalog'],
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

  it('runs ProfileEngine.extractPage against all 13 real HTML fixtures and extracts identifiers & expansion flags', async () => {
    const { profiles } = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));

    const cases = [
      { slug: 'philibert', type: 'catalog', url: 'https://www.philibertnet.com/fr/10808-jeux-de-societe', minCount: 12, checkFirstExternalId: '81887', checkFirstGtin: '03760146645790' },
      { slug: 'ludum', type: 'catalog', url: 'https://www.ludum.fr/8600-jeux-en-famille', minCount: 10, checkFirstExternalId: '14322', checkExpansion: true },
      { slug: 'zatu-games', type: 'catalog', url: 'https://zatu.com/collections/board-games', minCount: 12, checkFirstExternalId: 'pandemic-2013' },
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
      assert.ok(
        res.items.every((it) => typeof it.product_url === 'string' && /^https?:\/\//i.test(it.product_url)),
        `${c.slug}-${c.type}: every item must carry an absolute http(s) product_url`
      );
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
    assert.equal(amzDpRes.items[0].product_url, amzDpUrl);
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
    const resolvedQueries = [];
    const resolvedPayloads = [];
    const noHitClient = {
      async resolve(items) {
        for (const it of items) {
          resolvedQueries.push(it.name);
          resolvedPayloads.push(it);
        }
        return items.map(() => ({ matched: false, slug: null, resolved_by: 'miss' }));
      },
    };
    const ddCoverage = await resolveCandidatesWithBgm(ddFiltered.candidates, {
      bgmClient: noHitClient,
      sourceUrl: ddUrl,
      shopDomain: 'dungeondice.it',
      pageType: 'promos',
    });
    assert.equal(
      ddCoverage.miss_urls['Azul'],
      'https://www.dungeondice.it/28001-azul.html'
    );
    assert.equal(
      ddCoverage.miss_urls['Cascadia: Punti di Riferimento - Espansione'],
      'https://www.dungeondice.it/28004-cascadia-espansione.html'
    );
    assert.ok(
      resolvedPayloads.every((it) => typeof it.product_url === 'string' && it.product_url.startsWith('https://www.dungeondice.it/')),
      'resolve payloads must carry extracted product_url'
    );
    const expansionTitles = ddFiltered.candidates.filter((c) => c.is_expansion).map((c) => c.cleanedName);
    assert.ok(expansionTitles.length > 0);
    for (const expTitle of expansionTitles) {
      const prefix = expTitle.split(/\s*[:\-–—|]\s*/)[0].trim();
      assert.ok(!resolvedQueries.includes(prefix), `Expansion "${expTitle}" must NOT trigger base-game lookup for "${prefix}"`);
    }
  });
});
