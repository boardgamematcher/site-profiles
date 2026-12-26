import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  filterCandidates,
  findFixturePath,
  resolveCandidatesWithBgm,
} from '../scripts/check-live-shops.mjs';
import { formatHtmlReport } from '../scripts/render-html-report.mjs';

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
      { name: 'Cascadia: Landmarks Promo Bundle', bgg_id: null, gtin: null },
      { name: 'Dragon Shield Sleeves Standard', bgg_id: null, gtin: null },
      { name: 'Unknown Indie Prototype', bgg_id: null, gtin: null },
    ];

    const filtered = filterCandidates(raw, profile, 'www.amazon.it');
    assert.equal(filtered.excludedAccessories, 1);
    assert.equal(filtered.candidates.length, 4);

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
        if (query === 'Cascadia') return [{ name: 'Cascadia', slug: 'cascadia' }];
        return [];
      },
    };

    const coverage = await resolveCandidatesWithBgm(filtered.candidates, {
      bgmClient: fakeBgmClient,
      sourceUrl: 'https://www.amazon.it/s?k=board+games',
    });

    assert.equal(coverage.candidate_count, 4);
    assert.equal(coverage.matched_count, 3);
    assert.equal(coverage.discovery_pct, 75);
    assert.deepEqual(coverage.misses, ['Unknown Indie Prototype']);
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
  it('resolves dated HTML fixtures for all 4 WAF-blocked public shops', () => {
    for (const slug of ['philibert', 'ludum', 'gamenerdz', 'chaos-cards']) {
      const p = findFixturePath({}, slug, 'catalog');
      assert.ok(p, `Expected dated fixture for ${slug}-catalog`);
      const html = readFileSync(p, 'utf8');
      assert.ok(html.length > 500, `Expected non-empty HTML fixture for ${slug}`);
    }
  });

  it('enables catalog_badges and public flag on Amazon Search Results', () => {
    const { profiles } = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));
    const amazonSearch = profiles.find((p) => p.name === 'Amazon Search Results');
    assert.ok(amazonSearch, 'Amazon Search Results profile must exist');
    assert.equal(amazonSearch.catalog_badges, true);
    assert.equal(amazonSearch.public, true);
  });
});
