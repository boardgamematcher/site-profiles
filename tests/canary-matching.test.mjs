import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterCandidates,
  resolveCandidatesWithBgm,
} from '../scripts/check-live-shops.mjs';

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
