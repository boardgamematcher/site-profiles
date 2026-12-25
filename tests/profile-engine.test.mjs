import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ProfileEngine from '../runtime/index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const profilesDoc = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));

/** Minimal in-memory DOM stand-in for testing extractPage without external deps. */
function makeElement({
  tagName = 'DIV',
  textContent = '',
  attrs = {},
  children = [],
  previousElementSibling = null,
  selectorMap = {},
  matchesFn = null,
  extra = {},
} = {}) {
  const el = {
    tagName,
    textContent,
    previousElementSibling,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    querySelector(sel) {
      const list = this.querySelectorAll(sel);
      return list.length > 0 ? list[0] : null;
    },
    querySelectorAll(sel) {
      if (Object.prototype.hasOwnProperty.call(selectorMap, sel)) {
        return selectorMap[sel];
      }
      const out = [];
      for (const child of children) {
        if (child.matches?.(sel)) out.push(child);
        if (child.querySelectorAll) out.push(...child.querySelectorAll(sel));
      }
      return out;
    },
    matches(sel) {
      if (matchesFn) return matchesFn(sel);
      if (sel === 'a[href]') return tagName === 'A' && Boolean(attrs.href);
      return false;
    },
    ...extra,
  };
  if (attrs.src) el.src = attrs.src;
  if (attrs.href) el.href = attrs.href;
  return el;
}

function makeDoc({ url = 'https://example.com/', byId = {}, selectorMap = {} } = {}) {
  return {
    location: { href: url },
    baseURI: url,
    getElementById(id) {
      return byId[id] || null;
    },
    querySelector(sel) {
      const list = this.querySelectorAll(sel);
      return list.length > 0 ? list[0] : null;
    },
    querySelectorAll(sel) {
      return selectorMap[sel] || [];
    },
  };
}

describe('ProfileEngine.matchProfile & deriveManifestDomains', () => {
  it('matches real URLs using first-match-wins and respects requireFeature', () => {
    const pdp = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.amazon.in/dp/B077MZ2MPW'
    );
    assert.equal(pdp?.name, 'Amazon Product Page');

    const zatu = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://zatu.com/en-fr/products/pandemic-2013',
      { requireFeature: 'product_overlay' }
    );
    assert.equal(zatu?.name, 'Zatu Games Product Page');

    const veepee = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://es.privalia.com/es/catalog/12345',
      { requireFeature: 'next_data' }
    );
    assert.equal(veepee?.name, 'Veepee Catalog');
  });

  it('supports allowDomainFallback across multi-TLD domains[]', () => {
    const strict = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.amazon.sg/some-unmatched-path'
    );
    assert.equal(strict, null);

    const fallback = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.amazon.sg/some-unmatched-path',
      { allowDomainFallback: true }
    );
    assert.equal(fallback?.domain, 'amazon.com');
  });

  it('derives manifest domains and wildcard host permissions without MULTI_TLD', () => {
    const derived = ProfileEngine.deriveManifestDomains(profilesDoc.profiles);
    assert.ok(derived.domains.includes('amazon.in'));
    assert.ok(derived.domains.includes('amazon.sg'));
    assert.ok(derived.domains.includes('privalia.com'));
    assert.ok(derived.domains.includes('zatu.com'));
    assert.ok(derived.wildcardDomains.includes('privalia.com'));
    assert.ok(derived.wildcardDomains.includes('veepee.be'));
    assert.ok(derived.hostPermissions.includes('*://*.privalia.com/*'));
    assert.ok(derived.hostPermissions.includes('https://www.philibertnet.com/*'));
    assert.ok(!derived.wildcardDomains.includes('philibertnet.com'));
  });
});

describe('ProfileEngine retail normalization & title variants', () => {
  it('rejects multilingual accessories and TCG products', () => {
    assert.equal(ProfileEngine.cleanTitle('Dragon Shield Sleeves Standard', 'philibertnet.com'), null);
    assert.equal(ProfileEngine.cleanTitle('Koszulki ochronne 63x88', 'rebel.pl'), null);
    assert.equal(ProfileEngine.cleanTitle('Bustine protettive 100pz', 'dungeondice.it'), null);
    assert.equal(ProfileEngine.cleanTitle('Pokemon Elite Trainer Box', 'amazon.fr'), null);
    assert.equal(ProfileEngine.cleanTitle('Tapis multijeux néoprène', 'amazon.fr'), null);
    assert.equal(
      ProfileEngine.cleanTitle('"Brims" Barone, Midway Mobster (UNF-163) - Unfinity [Uncommon]', 'boardgamebliss.com'),
      null
    );
    assert.equal(
      ProfileEngine.cleanTitle('Cardfight!! Vanguard Special Series Random Master Decks - DZ-SS17', 'parkage.com'),
      null
    );
  });

  it('cleans Parkage and Amazon titles while keeping expansions intact', () => {
    assert.equal(
      ProfileEngine.cleanTitle('Wingspan - En stock', 'www.parkage.com'),
      'Wingspan'
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Iello - 51234 - King of Tokyo, Jeu de Société à partir de 8 ans',
        'www.amazon.fr'
      ),
      'King of Tokyo'
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Asmodee Azul Base Game, Family Board Game, Game of the Year 2018, German',
        'www.amazon.de'
      ),
      'Azul'
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Rebel | Azul (edycja polska) | Gra planszowa | Gra rodzinna | Wiek 8+',
        'www.amazon.pl'
      ),
      'Azul'
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Asmodee | Azul |The Beautifully Tactile Tile-Laying Board Game',
        'www.amazon.co.uk'
      ),
      'Azul'
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Wingspan Board Game Oceania Expansion',
        'www.amazon.com'
      ),
      'Wingspan Board Game Oceania Expansion'
    );
  });

  it('strips multilingual catalog notes including it/pl/es/de/uk and generates variants', () => {
    const variants = ProfileEngine.buildTitleVariants('Asmodee - Azul (it)');
    assert.ok(variants.includes('Asmodee - Azul (it)'));
    assert.ok(variants.includes('Asmodee - Azul'));
    assert.ok(variants.includes('Azul'));

    assert.equal(ProfileEngine.buildTitleVariants('Jungle Speed (edycja polska)').at(-1), 'Jungle Speed');
    assert.equal(ProfileEngine.buildTitleVariants('Kingdom Crossing (engl.)').at(-1), 'Kingdom Crossing');
    assert.equal(ProfileEngine.buildTitleVariants('Warcrow Adventures Core Box - engl.').at(-1), 'Warcrow Adventures Core Box');
    assert.equal(ProfileEngine.buildTitleVariants('Cryo de.').at(-1), 'Cryo');
    assert.equal(ProfileEngine.buildTitleVariants('Pandemic (2013)').at(-1), 'Pandemic');
    assert.equal(ProfileEngine.buildTitleVariants('Heroes of Might and Magic III: Gra planszowa').at(-1), 'Heroes of Might and Magic III');
  });

  it('strips suffix before prefix in cleanGameTitle', () => {
    const cleaned = ProfileEngine.cleanGameTitle('Publisher - Ark Nova - de 2 à 4 joueurs', {
      strip_prefix_pattern: '^Publisher - ',
      strip_suffix_pattern: ' - de \\d+ à \\d+ joueurs$',
    });
    assert.equal(cleaned, 'Ark Nova');
  });
});

describe('ProfileEngine.extractPage', () => {
  it('extracts from __NEXT_DATA__ and falls back to React Fiber Redux state', () => {
    const profile = {
      name: 'Veepee Catalog',
      domain: 'veepee.fr',
      url_pattern: 'veepee\\.fr/fr/catalog/',
      page_type: 'catalog',
      data_source: 'next_data',
      next_data: {
        items_path: 'props.initialState.catalog.items',
        fields: {
          name: 'title',
          price: 'pricing.amount',
          currency: 'pricing.currency',
          image: 'medias[0].url',
        },
      },
    };

    const nextScript = makeElement({
      textContent: JSON.stringify({
        props: {
          initialState: {
            catalog: {
              items: [
                {
                  title: 'Cascadia',
                  pricing: { amount: 29.9, currency: 'EUR' },
                  medias: [{ url: 'https://cdn.example/cascadia.jpg' }],
                },
                {
                  title: 'Tapis de jeu néoprène',
                  pricing: { amount: 19.9, currency: 'EUR' },
                  medias: [{ url: 'https://cdn.example/mat.jpg' }],
                },
              ],
            },
          },
        },
      }),
    });

    const doc = makeDoc({
      url: 'https://www.veepee.fr/fr/catalog/123',
      byId: { __NEXT_DATA__: nextScript },
    });

    const res = ProfileEngine.extractPage(doc, doc.location.href, [profile]);
    assert.equal(res.stats.strategy, 'next_data');
    assert.equal(res.count, 1);
    assert.equal(res.excludedAccessories, 1);
    assert.equal(res.items[0].name, 'Cascadia');
    assert.equal(res.items[0].price, '29.9 EUR');
    assert.equal(res.items[0].image, 'https://cdn.example/cascadia.jpg');

    // Redux fallback when __NEXT_DATA__ is absent
    const nextRoot = {
      __reactFiber123: {
        memoizedProps: {
          store: {
            getState: () => ({
              catalog: {
                items: [{ title: 'Heat: Pedal to the Metal', medias: [] }],
              },
            }),
          },
        },
      },
    };
    const spaDoc = makeDoc({
      url: 'https://www.veepee.fr/fr/catalog/456',
      byId: { __next: nextRoot },
    });
    const spaRes = ProfileEngine.extractPage(spaDoc, spaDoc.location.href, profile);
    assert.equal(spaRes.count, 1);
    assert.equal(spaRes.items[0].name, 'Heat: Pedal to the Metal');
  });

  it('extracts cards with lazy images, BGG IDs, links, and requireImage', () => {
    const profile = {
      name: 'Shop Cards',
      domain: 'shop.example',
      url_pattern: 'shop\\.example/catalog',
      page_type: 'catalog',
      card_selector: '.card',
      selector: '.title',
      image_selector: 'img',
      bgg_id_selector: 'a.bgg',
    };

    const titleEl1 = makeElement({
      tagName: 'A',
      textContent: '  Terraforming Mars  ',
      attrs: { href: '/game/terraforming-mars' },
    });
    const imgEl1 = makeElement({
      tagName: 'IMG',
      attrs: { 'data-src': 'https://shop.example/tm.jpg' },
    });
    const bggEl1 = makeElement({
      tagName: 'A',
      attrs: { href: 'https://boardgamegeek.com/boardgame/167791/terraforming-mars' },
    });
    const card1 = makeElement({
      selectorMap: {
        '.title': [titleEl1],
        img: [imgEl1],
        'a.bgg': [bggEl1],
        'a[href]': [titleEl1],
      },
    });

    const titleEl2 = makeElement({ textContent: 'Broken Image Game' });
    const card2 = makeElement({
      selectorMap: { '.title': [titleEl2], img: [], 'a.bgg': [], 'a[href]': [] },
    });

    const doc = makeDoc({
      url: 'https://shop.example/catalog',
      selectorMap: { '.card': [card1, card2], 'a[href]': [titleEl1] },
    });

    const res = ProfileEngine.extractPage(doc, doc.location.href, profile, {
      requireImage: true,
      includeLinks: true,
    });
    assert.equal(res.stats.strategy, 'cards');
    assert.equal(res.stats.cards, 2);
    assert.equal(res.count, 1);
    assert.equal(res.items[0].name, 'Terraforming Mars');
    assert.equal(res.items[0].bgg_id, 167791);
    assert.equal(res.items[0].image, 'https://shop.example/tm.jpg');
    assert.ok(res.links.includes('https://shop.example/game/terraforming-mars'));
  });

  it('extracts product pages with JSON-LD GTIN-14 and title_fallbacks', () => {
    const profile = {
      name: 'Shop PDP',
      domain: 'shop.example',
      url_pattern: 'shop\\.example/p/',
      page_type: 'product',
      selector: 'h1.missing',
      product_overlay: {
        title_fallbacks: [{ type: 'json_ld' }],
      },
    };

    const ldScript = makeElement({
      textContent: JSON.stringify({
        '@type': 'Product',
        name: 'Ark Nova',
        gtin13: '4260402316918',
        author: { name: 'Mathias Wigge' },
      }),
    });

    const doc = makeDoc({
      url: 'https://shop.example/p/ark-nova',
      selectorMap: {
        'h1.missing': [],
        'script[type="application/ld+json"]': [ldScript],
      },
    });

    const res = ProfileEngine.extractPage(doc, doc.location.href, profile);
    assert.equal(res.stats.strategy, 'product');
    assert.equal(res.count, 1);
    assert.equal(res.items[0].name, 'Ark Nova');
    assert.equal(res.items[0].gtin, '04260402316918');
    assert.equal(res.items[0].designer, 'Mathias Wigge');
    assert.equal(res.items[0].is_primary, true);
  });

  it('extracts GTIN-14 from spec tables and Amazon ASIN external_id from URL', () => {
    const profile = {
      name: 'Amazon Product Page',
      domain: 'amazon.com',
      url_pattern: 'amazon\\.de/(?:[^?#]*/)?dp/[A-Z0-9]{10}',
      page_type: 'product',
      selector: '#productTitle',
    };
    const h1 = makeElement({ textContent: 'Asmodee Azul Base Game, Family Board Game' });
    const th = makeElement({ textContent: 'EAN' });
    const td = makeElement({ textContent: '4015566025790' });
    const tr = makeElement({
      selectorMap: { th: [th], td: [td] },
    });
    const doc = makeDoc({
      url: 'https://www.amazon.de/dp/B099K434C4',
      selectorMap: {
        '#productTitle': [h1],
        'script[type="application/ld+json"]': [],
        '[itemprop="gtin14"], [itemprop="gtin13"], [itemprop="gtin12"], [itemprop="gtin8"], [itemprop="gtin"]': [],
        tr: [tr],
        dt: [],
        '.product-features li, .data-sheet li': [],
        '#detailBullets_feature_div li .a-list-item, .detail-bullet-list li .a-list-item': [],
      },
    });
    const res = ProfileEngine.extractPage(doc, doc.location.href, profile);
    assert.equal(res.count, 1);
    assert.equal(res.items[0].name, 'Azul');
    assert.equal(res.items[0].gtin, '04015566025790');
    assert.equal(res.items[0].external_id, 'B099K434C4');
  });

  it('validates GTIN-14 check digits strictly', () => {
    assert.equal(ProfileEngine.normalizeGtin14('4260402316918'), '04260402316918');
    assert.equal(ProfileEngine.normalizeGtin14('4260402316914'), null);
    assert.equal(ProfileEngine.normalizeGtin14('0000000000000'), null);
  });
});
