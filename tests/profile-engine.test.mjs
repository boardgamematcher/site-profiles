import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import ProfileEngine from '../runtime/index.mjs';
import { parseHtmlDocument } from './helpers/html-dom.mjs';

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

    const mobilePdp = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.amazon.fr/gp/aw/d/B07FCLL8JB?ref=mw_dp_a_ping'
    );
    assert.equal(mobilePdp?.name, 'Amazon Product Page');

    const bePdp = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.amazon.com.be/dp/B07FCLL8JB'
    );
    assert.equal(bePdp?.name, 'Amazon Product Page');

    const beSearch = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.amazon.com.be/s?k=azul'
    );
    assert.equal(beSearch?.name, 'Amazon Search Results');

    assert.equal(
      ProfileEngine.extractExternalId(
        'https://www.amazon.co.uk/gp/aw/d/B077MZ2MPW/ref=mw_dp',
        null,
        mobilePdp
      ),
      'B077MZ2MPW'
    );
    assert.equal(
      ProfileEngine.extractExternalId(
        'https://www.amazon.com.be/gp/aw/d/B07FCLL8JB',
        null,
        null
      ),
      'B07FCLL8JB'
    );

    const zatu = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://zatu.com/en-fr/products/pandemic-2013',
      { requireFeature: 'product_overlay' }
    );
    assert.equal(zatu?.name, 'Zatu Games Product Page');
    assert.equal(zatu?.domain, 'zatu.com');

    const zatuCollectionPdp = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://zatu.com/collections/board-games/products/pandemic-2013'
    );
    assert.equal(zatuCollectionPdp?.name, 'Zatu Games Product Page');
    assert.equal(
      ProfileEngine.extractExternalId(
        'https://zatu.com/collections/board-games/products/pandemic-2013',
        null,
        zatuCollectionPdp
      ),
      'pandemic-2013'
    );

    const zatuCat = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://zatu.com/collections/board-games'
    );
    assert.equal(zatuCat?.name, 'Zatu Games');
    assert.equal(zatuCat?.domain, 'zatu.com');
    assert.equal(zatuCat?.badge_corner, 'top-left');

    const ludumPdp = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.ludum.fr/jeux-d-ambiance-en-famille/flip-7-8516'
    );
    assert.equal(ludumPdp?.name, 'Ludum Product Page');
    assert.equal(
      ProfileEngine.extractExternalId(
        'https://www.ludum.fr/jeux-d-ambiance-en-famille/flip-7-8516',
        null,
        ludumPdp
      ),
      '8516'
    );
    assert.equal(
      ProfileEngine.extractExternalId(
        'https://www.ludum.fr/sleeves-deck-box/protege-carte-zacatrus-sleeves-4650-v250#/146-tailles-ocean_premium_635_x_88_mm_zf010',
        null,
        ludumPdp
      ),
      '4650'
    );

    const ludumCat = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://www.ludum.fr/8600-jeux-en-famille'
    );
    assert.equal(ludumCat?.name, 'Ludum');
    assert.equal(ludumCat?.badge_corner, 'bottom-right');

    const veepee = ProfileEngine.matchProfile(
      profilesDoc.profiles,
      'https://es.privalia.com/es/catalog/12345',
      { requireFeature: 'next_data' }
    );
    assert.equal(veepee?.name, 'Veepee Catalog');
  });

  it('routes Philibert editorial/awards URLs to catalog_badges and keeps .html URLs on Philibert Product Page (BGM-1874)', () => {
    for (const nonProductUrl of [
      'https://www.philibertnet.com/fr/awards/3-as-d-or',
      'https://www.philibertnet.com/en/awards/1-spiel-des-jahres',
      'https://www.philibertnet.com/fr/content/12-qui-sommes-nous',
    ]) {
      const matched = ProfileEngine.matchProfile(profilesDoc.profiles, nonProductUrl);
      assert.equal(matched?.name, 'Philibert Search / Category', `Expected catalog profile for ${nonProductUrl}`);
      assert.equal(matched?.page_type, 'catalog');
      assert.equal(matched?.catalog_badges, true);
    }

    for (const pdpUrl of [
      'https://www.philibertnet.com/fr/matagot/81887-wingspan-3760146645790.html',
      'https://www.philibertnet.com/en/matagot/81887-wingspan-3760146645790.html?search_query=wingspan',
      'https://www.philibertnet.com/de/matagot/81887-wingspan-3760146645790.html#description',
      'https://www.philibertnet.com/es/matagot/81887-wingspan.html',
      'https://www.philibertnet.com/it/matagot/81887-wingspan.html',
    ]) {
      const matched = ProfileEngine.matchProfile(profilesDoc.profiles, pdpUrl);
      assert.equal(matched?.name, 'Philibert Product Page', `Expected product profile for ${pdpUrl}`);
      assert.equal(matched?.page_type, 'product');
    }

    const awardsUrl = 'https://www.philibertnet.com/fr/awards/3-as-d-or';
    const awardsHtml = readFileSync(resolve(ROOT, 'fixtures/philibert-awards-2026-12-30.html'), 'utf8');
    const awardsDoc = parseHtmlDocument(awardsHtml, awardsUrl);
    const res = ProfileEngine.extractPage(awardsDoc, awardsUrl, profilesDoc.profiles);
    assert.equal(res.profile?.name, 'Philibert Search / Category');
    assert.equal(res.profile?.catalog_badges, true);
    assert.deepEqual(
      res.items.map((item) => item.name),
      ['Toy Battle', "L'île des Mookies", 'Zenith', 'Civolution']
    );
    assert.deepEqual(
      res.items.map((item) => item.external_id),
      ['150101', '150102', '150103', '150104']
    );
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
    assert.ok(derived.domains.includes('amazon.com.be'));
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
    assert.equal(
      ProfileEngine.cleanTitle(
        'Matagot Wingspan Extension Europe - Collection Bird pour 1 à 5 Joueurs dès 10 ans (édition française)',
        'www.amazon.fr'
      ),
      'Wingspan Extension Europe'
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Wingspan Pocket - Jeu de société Famille - en Français',
        'www.amazon.fr'
      ),
      'Wingspan Pocket'
    );
    for (const [raw, expected] of [
      ['Super Meeple - Ark Nova - Jeu de Société', 'Ark Nova'],
      ['Pixie Games - Mindbug - Jeu de Cartes', 'Mindbug'],
      ['Bombyx - Sea Salt & Paper - Jeu de Société', 'Sea Salt & Paper'],
      ['Lumberjacks - Trek 12 - Jeu de Société', 'Trek 12'],
    ]) {
      assert.equal(ProfileEngine.cleanTitle(raw, 'www.amazon.fr'), expected);
    }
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
    assert.deepEqual(
      ProfileEngine.buildTitleVariants(
        'Stonemaier Games , Wingspan 2nd Edition , Board Game , Ages 14+, 1-5 Players , 40-70 Minutes',
        { hostname: 'www.amazon.fr' }
      ),
      [
        'Stonemaier Games , Wingspan 2nd Edition , Board Game , Ages 14+, 1-5 Players , 40-70 Minutes',
        'Wingspan 2nd Edition , Board Game , Ages 14+, 1-5 Players , 40-70 Minutes',
        'Wingspan 2nd Edition',
        'Wingspan',
      ]
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Stonemaier Games , Wingspan 2nd Edition , Board Game , Ages 14+, 1-5 Players , 40-70 Minutes',
        'www.amazon.fr'
      ),
      'Wingspan 2nd Edition'
    );
    assert.equal(
      ProfileEngine.cleanTitle(
        'Stonemaier Games , Wingspan 2nd Edition , Ages 14+, 1-5 Players',
        'www.amazon.fr'
      ),
      'Wingspan 2nd Edition'
    );
    assert.deepEqual(ProfileEngine.buildTitleVariants('Wingspan 2nd Edition'), [
      'Wingspan 2nd Edition',
      'Wingspan',
    ]);
    assert.deepEqual(ProfileEngine.buildTitleVariants('Wingspan (2nd Edition)'), [
      'Wingspan (2nd Edition)',
      'Wingspan',
    ]);
    assert.deepEqual(ProfileEngine.buildTitleVariants('Wingspan - 2ème édition'), [
      'Wingspan - 2ème édition',
      'Wingspan',
    ]);
    assert.deepEqual(ProfileEngine.buildTitleVariants('2nd Edition'), ['2nd Edition']);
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

  it('converts valid ISBN-10 (including X check digit) to EAN-13 / GTIN-14 and extracts ISBN-10 labels', () => {
    assert.equal(ProfileEngine.normalizeGtin14('0441172717'), '09780441172719');
    assert.equal(ProfileEngine.normalizeGtin14('0-441-17271-7'), '09780441172719');
    assert.equal(ProfileEngine.normalizeGtin14('1-55860-832-x'), '09781558608320');
    assert.equal(ProfileEngine.normalizeGtin14('0441172718'), null);
    assert.equal(ProfileEngine.normalizeGtin14('0000000000'), null);

    const isbn10Label = makeElement({ tagName: 'SPAN', textContent: 'ISBN-10\u200f\u00a0:\u200e' });
    const isbn10Val = makeElement({ tagName: 'SPAN', textContent: '\u200e1-55860-832-X' });
    isbn10Label.nextElementSibling = isbn10Val;
    const bullet = makeElement({ selectorMap: { 'span.a-text-bold': [isbn10Label] } });
    const doc = makeDoc({
      url: 'https://www.amazon.co.uk/dp/155860832X',
      selectorMap: {
        '#productTitle': [makeElement({ textContent: 'Test Gamebook' })],
        'script[type="application/ld+json"]': [],
        '[itemprop="gtin14"], [itemprop="gtin13"], [itemprop="gtin12"], [itemprop="gtin8"], [itemprop="gtin"], [itemprop="isbn"]': [],
        tr: [],
        dt: [],
        '.product-features li, .data-sheet li': [],
        '#detailBullets_feature_div li .a-list-item, .detail-bullet-list li .a-list-item': [bullet],
      },
    });
    assert.deepEqual(
      ProfileEngine.extractGtinsFromDoc(doc, doc.location.href),
      ['09781558608320']
    );
  });

  it('normalizes GTINs with spaces/hyphens and extracts ISBN-13 from JSON-LD, microdata, and spec tables', () => {
    assert.equal(ProfileEngine.normalizeGtin14('401-5566-025790'), '04015566025790');
    assert.equal(ProfileEngine.normalizeGtin14('978-2-37896-123-7'), '09782378961237');
    assert.equal(ProfileEngine.normalizeGtin14('979 10 91234 56 6'), '09791091234566');

    const profile = {
      name: 'Amazon Product Page',
      domain: 'amazon.com',
      url_pattern: 'amazon\\.fr/(?:[^?#]*/)?dp/[A-Z0-9]{10}',
      page_type: 'product',
      selector: '#productTitle',
    };

    const h1 = makeElement({ textContent: 'Unlock! Game Adventures' });
    const isbnLiLabel = makeElement({ tagName: 'SPAN', textContent: 'ISBN-13\u200f\u00a0:\u200e' });
    const isbnLiVal = makeElement({ tagName: 'SPAN', textContent: '\u200e978-2-37896-123-7' });
    isbnLiLabel.nextElementSibling = isbnLiVal;
    const isbnBullet = makeElement({ selectorMap: { 'span.a-text-bold': [isbnLiLabel] } });

    const doc = makeDoc({
      url: 'https://www.amazon.fr/dp/B09XYZ1234',
      selectorMap: {
        '#productTitle': [h1],
        'script[type="application/ld+json"]': [],
        '[itemprop="gtin14"], [itemprop="gtin13"], [itemprop="gtin12"], [itemprop="gtin8"], [itemprop="gtin"], [itemprop="isbn"]': [],
        tr: [],
        dt: [],
        '.product-features li, .data-sheet li': [],
        '#detailBullets_feature_div li .a-list-item, .detail-bullet-list li .a-list-item': [isbnBullet],
      },
    });

    const res = ProfileEngine.extractPage(doc, doc.location.href, profile);
    assert.equal(res.items[0].gtin, '09782378961237');
    assert.deepEqual(res.items[0].gtins, ['09782378961237']);

    const ldDoc = makeDoc({
      url: 'https://shop.example/p/exit-book',
      selectorMap: {
        h1: [makeElement({ textContent: 'Exit: The Book' })],
        'script[type="application/ld+json"]': [
          makeElement({
            textContent: JSON.stringify({ '@type': 'Product', name: 'Exit: The Book', isbn: '979-10-91234-56-6' }),
          }),
        ],
      },
    });
    const ldRes = ProfileEngine.extractPage(ldDoc, ldDoc.location.href, {
      name: 'Book Shop PDP',
      domain: 'shop.example',
      url_pattern: 'shop\\.example/p/',
      page_type: 'product',
      selector: 'h1',
    });
    assert.equal(ldRes.items[0].gtin, '09791091234566');
    assert.deepEqual(ldRes.items[0].gtins, ['09791091234566']);
  });

  it('targets primary Product among >1 JSON-LD nodes and returns ordered gtins[] with gtin fallback', () => {
    const profile = {
      name: 'Shop PDP',
      domain: 'shop.example',
      url_pattern: 'shop\\.example/p/',
      page_type: 'product',
      selector: 'h1',
    };

    // Case 1: Main product + related product in JSON-LD + dual GTINs (gtin13 + upc/gtin12)
    const ldMulti = makeElement({
      textContent: JSON.stringify([
        {
          '@type': 'Product',
          name: 'Wyrmspan',
          url: 'https://shop.example/p/wyrmspan',
          gtin13: '3770023050203',
        },
        {
          '@type': 'Product',
          name: 'Wingspan',
          url: 'https://shop.example/p/wingspan',
          gtin13: '3760146645790',
          gtin12: '653341028211',
        },
      ]),
    });
    const docUrlMatch = makeDoc({
      url: 'https://shop.example/p/wingspan',
      selectorMap: {
        h1: [makeElement({ textContent: 'Wingspan' })],
        'script[type="application/ld+json"]': [ldMulti],
      },
    });
    const res1 = ProfileEngine.extractPage(docUrlMatch, docUrlMatch.location.href, profile);
    assert.deepEqual(res1.items[0].gtins, ['03760146645790', '00653341028211']);
    assert.equal(res1.items[0].gtin, '03760146645790');

    // Case 2: Multiple Product JSON-LD nodes without URLs, disambiguated by <h1>
    const ldH1 = makeElement({
      textContent: JSON.stringify({
        '@graph': [
          { '@type': 'Product', name: 'Azul', gtin13: '3770023050203' },
          { '@type': 'Product', name: 'Wingspan', gtin13: '3760146645790' },
        ],
      }),
    });
    const docH1Match = makeDoc({
      url: 'https://shop.example/p/12345',
      selectorMap: {
        h1: [makeElement({ textContent: 'Wingspan - Édition Française' })],
        'script[type="application/ld+json"]': [ldH1],
      },
    });
    assert.deepEqual(
      ProfileEngine.extractGtinsFromDoc(docH1Match, docH1Match.location.href),
      ['03760146645790']
    );
    assert.equal(
      ProfileEngine.extractGtinFromDoc(docH1Match, docH1Match.location.href),
      '03760146645790'
    );

    // Case 3: ProductGroup / Product with hasVariant collects variant GTINs in order
    const ldVariants = makeElement({
      textContent: JSON.stringify({
        '@type': 'Product',
        name: 'Wingspan',
        hasVariant: [
          { '@type': 'Product', gtin13: '3760146645790' },
          { '@type': 'Product', gtin13: '4260402316918' },
        ],
      }),
    });
    const docVariants = makeDoc({
      url: 'https://shop.example/p/wingspan',
      selectorMap: {
        h1: [makeElement({ textContent: 'Wingspan' })],
        'script[type="application/ld+json"]': [ldVariants],
      },
    });
    assert.deepEqual(
      ProfileEngine.extractGtinsFromDoc(docVariants, docVariants.location.href),
      ['03760146645790', '04260402316918']
    );

    // Case 4: Unrelated multi-product JSON-LD without URL or <h1> match returns []
    const docUnmatched = makeDoc({
      url: 'https://shop.example/catalog',
      selectorMap: {
        h1: [makeElement({ textContent: 'Board Games Catalog' })],
        'script[type="application/ld+json"]': [ldH1],
      },
    });
    assert.deepEqual(ProfileEngine.extractGtinsFromDoc(docUnmatched, docUnmatched.location.href), []);
    assert.equal(ProfileEngine.extractGtinFromDoc(docUnmatched, docUnmatched.location.href), null);
  });

  it('extracts sku/mpn and publisher/brand from JSON-LD, microdata, and spec tables', () => {
    const profile = {
      name: 'Shop PDP',
      domain: 'shop.example',
      url_pattern: 'shop\\.example/p/',
      page_type: 'product',
      selector: 'h1',
    };

    const ldDoc = makeDoc({
      url: 'https://shop.example/p/wingspan',
      selectorMap: {
        h1: [makeElement({ textContent: 'Wingspan' })],
        'script[type="application/ld+json"]': [
          makeElement({
            textContent: JSON.stringify({
              '@type': 'Product',
              name: 'Wingspan',
              sku: '81887',
              mpn: 'MAT-WIN-001',
              brand: { '@type': 'Brand', name: 'Matagot' },
            }),
          }),
        ],
      },
    });
    const ldRes = ProfileEngine.extractPage(ldDoc, ldDoc.location.href, profile);
    assert.equal(ldRes.items[0].sku, 'MAT-WIN-001');
    assert.equal(ldRes.items[0].publisher, 'Matagot');

    const modelTh = makeElement({ textContent: 'Numéro du modèle de l\'article' });
    const modelTd = makeElement({ textContent: '\u200eNMG-AZU-FR' });
    const pubTh = makeElement({ textContent: 'Fabricant' });
    const pubTd = makeElement({ textContent: 'Next Move Games' });
    const specDoc = makeDoc({
      url: 'https://www.amazon.fr/dp/B07FCLL8JB',
      selectorMap: {
        '#productTitle': [makeElement({ textContent: 'Azul' })],
        tr: [
          makeElement({ selectorMap: { th: [modelTh], td: [modelTd] } }),
          makeElement({ selectorMap: { th: [pubTh], td: [pubTd] } }),
        ],
      },
    });
    const specRes = ProfileEngine.extractPage(specDoc, specDoc.location.href, {
      name: 'Amazon Product Page',
      domain: 'amazon.com',
      url_pattern: 'amazon\\.fr/(?:[^?#]*/)?dp/[A-Z0-9]{10}',
      page_type: 'product',
      selector: '#productTitle',
    });
    assert.equal(specRes.items[0].sku, 'NMG-AZU-FR');
    assert.equal(specRes.items[0].publisher, 'Next Move Games');
  });

  it('extracts #productDetails_* tables, multi-locale labels, and #bylineInfo with dynamic prefix decapitation', () => {
    const deHtml = `
      <html><body>
        <a id="bylineInfo">Besuchen Sie den Kosmos-Store</a>
        <span id="productTitle">Kosmos - 684129 - Die Siedler von Catan, Strategiespiel für Erwachsene</span>
        <table id="productDetails_techSpec_section_1">
          <tr><th>Hersteller</th><td>\u200eKosmos\u00a0Verlag</td></tr>
          <tr><th>Herstellerreferenz</th><td>684129</td></tr>
          <tr><td>EAN</td><td>\u200f4002051684129</td></tr>
        </table>
      </body></html>
    `;
    const deDoc = parseHtmlDocument(deHtml, 'https://www.amazon.de/dp/B0002HL51Q');
    const deRes = ProfileEngine.extractPage(deDoc, deDoc.location.href, profilesDoc.profiles);
    assert.equal(deRes.count, 1);
    assert.equal(deRes.items[0].publisher, 'Kosmos Verlag');
    assert.equal(deRes.items[0].sku, '684129');
    assert.equal(deRes.items[0].gtin, '04002051684129');

    // Unknown publisher from #bylineInfo dynamically stripped from title
    const frHtml = `
      <html><body>
        <a id="bylineInfo">Visiter la boutique Studio H</a>
        <span id="productTitle">Studio H - Orichalque, Jeu de Société Stratégie</span>
        <div id="productDetails_db_sections">
          <table>
            <tr><th>Numéro du modèle de l'article</th><td>STH-ORI-01</td></tr>
          </table>
        </div>
      </body></html>
    `;
    const frDoc = parseHtmlDocument(frHtml, 'https://www.amazon.fr/dp/B0B1234567');
    const frRes = ProfileEngine.extractPage(frDoc, frDoc.location.href, profilesDoc.profiles);
    assert.equal(frRes.count, 1);
    assert.equal(frRes.items[0].publisher, 'Studio H');
    assert.equal(frRes.items[0].sku, 'STH-ORI-01');
    assert.equal(frRes.items[0].name, 'Orichalque');

    // ES / IT / EN #bylineInfo + #productDetails_detailBullets_sections1
    const esHtml = `
      <html><body>
        <a id="bylineInfo">Visita la tienda de Zacatrus</a>
        <span id="productTitle">Zacatrus | Virus! | Juego de mesa</span>
        <div id="productDetails_detailBullets_sections1">
          <table>
            <tr><th>Fabricante</th><td>Tranjis Games</td></tr>
            <tr><th>Número de modelo del producto</th><td>TRJ001</td></tr>
          </table>
        </div>
      </body></html>
    `;
    const esDoc = parseHtmlDocument(esHtml, 'https://www.amazon.es/dp/B015I4G3Z4');
    const esRes = ProfileEngine.extractPage(esDoc, esDoc.location.href, profilesDoc.profiles);
    assert.equal(esRes.items[0].publisher, 'Tranjis Games');
    assert.equal(esRes.items[0].sku, 'TRJ001');
    assert.equal(esRes.items[0].name, 'Virus!');

    const comHtml = `
      <html><body>
        <a id="bylineInfo">Brand: Roxley</a>
        <span id="productTitle">Roxley - Brass: Birmingham</span>
      </body></html>
    `;
    const comDoc = parseHtmlDocument(comHtml, 'https://www.amazon.com/dp/B07KR4P41J');
    const comRes = ProfileEngine.extractPage(comDoc, comDoc.location.href, profilesDoc.profiles);
    assert.equal(comRes.items[0].publisher, 'Roxley');
    assert.equal(comRes.items[0].name, 'Brass: Birmingham');
  });

  it('extracts external_id using declarative external_id_pattern on cards and product pages', () => {
    const cardProfile = {
      name: 'Philibert Search / Category',
      domain: 'philibertnet.com',
      url_pattern: 'philibertnet\\.com/',
      page_type: 'catalog',
      card_selector: '.product-card',
      selector: '.product-card__title',
      external_id_pattern: 'philibertnet\\.com/(?:fr|en|de|es|it)/[^/]+/(\\d+)-',
    };

    const wishlistLink = makeElement({ tagName: 'A', attrs: { href: '#wishlist' } });
    const titleLink = makeElement({
      tagName: 'A',
      textContent: 'Wingspan',
      attrs: { href: '/fr/matagot/81887-wingspan-3760146645790.html' },
    });
    const card = makeElement({
      selectorMap: {
        '.product-card__title': [titleLink],
        'a[href]': [wishlistLink, titleLink],
      },
    });
    const doc = makeDoc({
      url: 'https://www.philibertnet.com/fr/10808-jeux-de-societe',
      selectorMap: { '.product-card': [card] },
    });

    const res = ProfileEngine.extractPage(doc, doc.location.href, cardProfile);
    assert.equal(res.items[0].external_id, '81887');
    assert.equal(res.items[0].gtin, '03760146645790');

    // PDP profile with card_selector (like Philibert / Ludiprix / Planszomania) uses pageUrl
    const pdpWithCardProfile = {
      name: 'Ludiprix Product Page',
      domain: 'ludiprix.fr',
      url_pattern: 'ludiprix\\.fr/item/show/',
      page_type: 'product',
      card_selector: '#main',
      selector: '.productname h1',
      external_id_pattern: 'ludiprix\\.fr/item/show/(\\d+)',
    };
    const breadcrumbLink = makeElement({ tagName: 'A', attrs: { href: '/item/search/?tags=2' } });
    const pdpMain = makeElement({
      selectorMap: {
        '.productname h1': [makeElement({ textContent: 'Partners' })],
        'a[href]': [breadcrumbLink],
      },
    });
    const pdpDoc = makeDoc({
      url: 'https://ludiprix.fr/item/show/1456',
      selectorMap: { '#main': [pdpMain] },
    });
    const pdpRes = ProfileEngine.extractPage(pdpDoc, pdpDoc.location.href, pdpWithCardProfile);
    assert.equal(pdpRes.items[0].external_id, '1456');

    assert.equal(
      ProfileEngine.extractExternalId(
        'https://www.rebel.pl/gry-planszowe/talisman-magia-i-miecz-5.-edycja-2023549.html',
        null,
        { external_id_pattern: 'rebel\\.pl/[^?#]+-(\\d+)\\.html' }
      ),
      '2023549'
    );
  });

  it('detects is_expansion via multilingual keywords and expansion_indicator_selector', () => {
    const cardProfile = {
      name: 'Shop Catalog',
      domain: 'shop.example',
      url_pattern: 'shop\\.example/',
      page_type: 'catalog',
      card_selector: '.card',
      selector: '.title',
      expansion_indicator_selector: '.badge-expansion',
    };

    const card1 = makeElement({
      selectorMap: {
        '.title': [makeElement({ textContent: 'Wingspan' })],
        '.badge-expansion': [],
      },
    });
    const card2 = makeElement({
      selectorMap: {
        '.title': [makeElement({ textContent: 'Cascadia: Landmarks Expansion' })],
        '.badge-expansion': [],
      },
    });
    const card3 = makeElement({
      selectorMap: {
        '.title': [makeElement({ textContent: 'Skyjo - Dodatek' })],
        '.badge-expansion': [],
      },
    });
    const card4 = makeElement({
      selectorMap: {
        '.title': [makeElement({ textContent: 'Dune: Imperium - Immortality' })],
        '.badge-expansion': [makeElement({ textContent: 'Extension' })],
      },
    });
    const card5 = makeElement({
      selectorMap: {
        '.title': [makeElement({ textContent: 'Marvel Champions: Captain America Hero Pack' })],
        '.badge-expansion': [],
      },
    });

    const doc = makeDoc({
      url: 'https://shop.example/catalog',
      selectorMap: { '.card': [card1, card2, card3, card4, card5] },
    });

    const res = ProfileEngine.extractPage(doc, doc.location.href, cardProfile);
    assert.equal(res.items[0].is_expansion, false);
    assert.equal(res.items[1].is_expansion, true);
    assert.equal(res.items[2].is_expansion, true);
    assert.equal(res.items[3].is_expansion, true);
    assert.equal(res.items[4].is_expansion, true);

    // Philibert #linked-products-tabs: "Est l'extension de" -> true, "Extensions" tab -> false
    const philiProfile = {
      name: 'Philibert Product Page',
      domain: 'philibertnet.com',
      url_pattern: 'philibertnet\\.com/fr/[^/]+/\\d+-',
      page_type: 'product',
      selector: 'h1',
      expansion_indicator_selector: '#linked-products-tabs [aria-controls]',
    };
    const baseDoc = makeDoc({
      url: 'https://www.philibertnet.com/fr/matagot/81887-wingspan-3760146645790.html',
      selectorMap: {
        h1: [makeElement({ textContent: 'Wingspan' })],
        '#linked-products-tabs [aria-controls]': [
          makeElement({ textContent: 'Extensions', attrs: { 'aria-controls': 'ext-panel' } }),
        ],
      },
    });
    assert.equal(ProfileEngine.extractPage(baseDoc, baseDoc.location.href, philiProfile).items[0].is_expansion, false);

    const expDoc = makeDoc({
      url: 'https://www.philibertnet.com/fr/matagot/99999-wingspan-europe-3760146645999.html',
      selectorMap: {
        h1: [makeElement({ textContent: 'Wingspan - Europe' })],
        '#linked-products-tabs [aria-controls]': [
          makeElement({ textContent: "Est l'extension de", attrs: { 'aria-controls': 'base-panel' } }),
        ],
      },
    });
    assert.equal(ProfileEngine.extractPage(expDoc, expDoc.location.href, philiProfile).items[0].is_expansion, true);
  });

  it('excludes accessory categories via accessory_category_selector and component/pack/gamebook titles', () => {
    assert.equal(ProfileEngine.cleanTitle('0200ct CardBoard Card Box', 'boardgamebliss.com'), null);
    assert.equal(ProfileEngine.cleanTitle('1" Blank White Counter Sheet (Half Sheet)', 'boardgamebliss.com'), null);
    assert.equal(ProfileEngine.cleanTitle("Murdoku © - L'original - Tome 1", 'espritjeu.com'), null);
    assert.equal(ProfileEngine.cleanTitle('Pack de 2 jeux : Azul + Splendor', 'philibertnet.com'), null);

    const profile = {
      name: 'Rebel.pl',
      domain: 'rebel.pl',
      url_pattern: 'rebel\\.pl/',
      page_type: 'catalog',
      card_selector: '.product',
      selector: 'h3.product__title a',
      accessory_category_selector: '.product__path',
    };
    const gameCard = makeElement({
      selectorMap: {
        'h3.product__title a': [makeElement({ textContent: 'Brass: Birmingham' })],
        '.product__path': [makeElement({ textContent: 'Gry planszowe / Strategiczne' })],
      },
    });
    const accCard = makeElement({
      selectorMap: {
        'h3.product__title a': [makeElement({ textContent: 'Rebel Classic Box' })],
        '.product__path': [makeElement({ textContent: 'Akcesoria / Pudełka i organizery' })],
      },
    });
    const doc = makeDoc({
      url: 'https://www.rebel.pl/gry-planszowe/',
      selectorMap: { '.product': [gameCard, accCard] },
    });
    const res = ProfileEngine.extractPage(doc, doc.location.href, profile);
    assert.equal(res.count, 1);
    assert.equal(res.excludedAccessories, 1);
    assert.equal(res.items[0].name, 'Brass: Birmingham');

    // Whitespace-only textContent must still fall back to title/aria-label attributes
    // and generic "Dice Games" breadcrumbs must NOT be excluded as accessories.
    const soProfile = {
      name: 'Spiele-Offensive',
      domain: 'spiele-offensive.de',
      url_pattern: 'spiele-offensive\\.de/',
      page_type: 'catalog',
      card_selector: 'li.ala',
      selector: 'a.alamain font',
      accessory_category_selector: '.attr a[title]',
    };
    const soAccCard = makeElement({
      selectorMap: {
        'a.alamain font': [makeElement({ textContent: 'Dungeon Crawler Carl Co-op' })],
        '.attr a[title]': [makeElement({ textContent: '\n  ', attrs: { title: 'Spielezubehoer' } })],
      },
    });
    const soDiceGameCard = makeElement({
      selectorMap: {
        'a.alamain font': [makeElement({ textContent: 'King of Tokyo' })],
        '.attr a[title]': [makeElement({ textContent: '  ', attrs: { title: 'Dice Games' } })],
      },
    });
    const soDoc = makeDoc({
      url: 'https://www.spiele-offensive.de/index.php?cmd=neuheiten',
      selectorMap: { 'li.ala': [soAccCard, soDiceGameCard] },
    });
    const soRes = ProfileEngine.extractPage(soDoc, soDoc.location.href, soProfile);
    assert.equal(soRes.count, 1);
    assert.equal(soRes.excludedAccessories, 1);
    assert.equal(soRes.items[0].name, 'King of Tokyo');
  });

  it('prevents base-game JSON-LD prefix matching on expansion headings and combines JSON-LD + spec GTINs', () => {
    const ldNodes = makeElement({
      textContent: JSON.stringify([
        { '@type': 'Product', name: 'Wingspan', gtin13: '3760146645790' },
        { '@type': 'Product', name: 'Azul', gtin13: '0826956610106' },
      ]),
    });
    const expDoc = makeDoc({
      url: 'https://shop.example/p/wingspan-oceania',
      selectorMap: {
        h1: [makeElement({ textContent: 'Wingspan: Oceania Expansion' })],
        'script[type="application/ld+json"]': [ldNodes],
      },
    });
    assert.deepEqual(ProfileEngine.extractGtinsFromDoc(expDoc, expDoc.location.href), []);

    // Primary JSON-LD EAN + spec table ISBN-13 combine into gtins[]
    const combinedDoc = makeDoc({
      url: 'https://shop.example/p/exit-book',
      selectorMap: {
        h1: [makeElement({ textContent: 'Exit: The Book' })],
        'script[type="application/ld+json"]': [
          makeElement({
            textContent: JSON.stringify({ '@type': 'Product', name: 'Exit: The Book', gtin13: '0826956610106' }),
          }),
        ],
        tr: [
          makeElement({
            selectorMap: {
              th: [makeElement({ textContent: 'ISBN-13' })],
              td: [makeElement({ textContent: '978-2-37896-123-7' })],
            },
          }),
        ],
      },
    });
    assert.deepEqual(
      ProfileEngine.extractGtinsFromDoc(combinedDoc, combinedDoc.location.href),
      ['00826956610106', '09782378961237']
    );
  });

  it('detects Amazon is_boardgame_category, preserves Games & Accessories parent, and flags is_bundle', () => {
    const usGameHtml = `
      <html><body>
        <div id="wayfinding-breadcrumbs_feature_div">
          <ul>
            <li><a href="/b">Toys &amp; Games</a></li>
            <li><a href="/b">Games &amp; Accessories</a></li>
            <li><a href="/b">Board Games</a></li>
          </ul>
        </div>
        <span id="productTitle">Wingspan Board Game</span>
      </body></html>
    `;
    const usDoc = parseHtmlDocument(usGameHtml, 'https://www.amazon.com/dp/B07YQ641NQ');
    const usRes = ProfileEngine.extractPage(usDoc, usDoc.location.href, profilesDoc.profiles);
    assert.equal(usRes.count, 1);
    assert.equal(usRes.items[0].is_boardgame_category, true);
    assert.equal(usRes.items[0].is_bundle, false);

    const bookHtml = `
      <html><body>
        <div id="wayfinding-breadcrumbs_feature_div">
          <ul>
            <li><a href="/b">Livres</a></li>
            <li><a href="/b">Science-fiction</a></li>
          </ul>
        </div>
        <span id="productTitle">Dune</span>
      </body></html>
    `;
    const bookDoc = parseHtmlDocument(bookHtml, 'https://www.amazon.fr/dp/2266320548');
    const bookDefault = ProfileEngine.extractPage(bookDoc, bookDoc.location.href, profilesDoc.profiles);
    assert.equal(bookDefault.count, 0);
    const bookUnfiltered = ProfileEngine.extractPage(bookDoc, bookDoc.location.href, profilesDoc.profiles, {
      filterAccessories: false,
    });
    assert.equal(bookUnfiltered.count, 1);
    assert.equal(bookUnfiltered.items[0].is_boardgame_category, false);

    const bundleHtml = `
      <html><body>
        <div id="wayfinding-breadcrumbs_feature_div">Jeux et Jouets › Jeux de société</div>
        <span id="productTitle">Catan + Extension 5-6 joueurs</span>
      </body></html>
    `;
    const bundleDoc = parseHtmlDocument(bundleHtml, 'https://www.amazon.fr/dp/B08BUNDLE1');
    const bundleDefault = ProfileEngine.extractPage(bundleDoc, bundleDoc.location.href, profilesDoc.profiles);
    assert.equal(bundleDefault.count, 0);
    const bundleUnfiltered = ProfileEngine.extractPage(bundleDoc, bundleDoc.location.href, profilesDoc.profiles, {
      filterAccessories: false,
    });
    assert.equal(bundleUnfiltered.items[0].is_bundle, true);
    assert.equal(bundleUnfiltered.items[0].is_boardgame_category, true);

    assert.equal(ProfileEngine.detectIsBundle('Pack Wingspan + Océanie', 'amazon.fr'), true);
    assert.equal(ProfileEngine.detectIsBundle('Wingspan: Oceania Expansion', 'amazon.com'), false);
    assert.equal(ProfileEngine.detectIsBundle('Catan: Cities & Knights', 'amazon.com'), false);
  });

  it('hardens Amazon /s? extraction against brand capture, missing ASIN, sponsored DOM markers, and book formats', () => {
    const searchHtml = `
      <html><body>
        <div class="s-main-slot">
          <div data-component-type="s-search-result" data-asin="B07PPHVY2C">
            <img class="s-image" src="/img/wingspan.jpg" />
            <div data-cy="title-recipe">
              <div class="a-row"><span class="a-size-base-plus">Matagot</span></div>
              <a href="/dp/B07PPHVY2C"><h2><span>Wingspan</span></h2></a>
            </div>
          </div>
          <div data-component-type="s-search-result" data-asin="">
            <img class="s-image" src="/img/carousel.jpg" />
            <h2><a href="/dp/B000000001"><span>Carousel Widget Item</span></a></h2>
          </div>
          <div data-component-type="s-search-result" data-asin="B08SPONS01" data-component-type-extra="sp">
            <span class="puis-sponsored-label-text">Sponsorisé</span>
            <img class="s-image" src="/img/sp.jpg" />
            <div data-cy="title-recipe">
              <a href="/dp/B08SPONS01"><h2><span>Ad Game Without Prefix</span></h2></a>
            </div>
          </div>
          <div data-component-type="s-search-result" data-asin="B08SPONS02">
            <img class="s-image" src="/img/sp2.jpg" />
            <h2><a href="/sspa/click?url=abc"><span>Hidden Sponsored Link</span></a></h2>
          </div>
          <div data-component-type="s-search-result" data-asin="B09BOOK001">
            <img class="s-image" src="/img/dune-book.jpg" />
            <div data-cy="title-recipe">
              <a href="/dp/B09BOOK001"><h2><span>Dune</span></h2></a>
            </div>
            <div class="a-row"><a class="a-text-bold" href="/dp/B09BOOK001">Format Kindle</a></div>
          </div>
        </div>
      </body></html>
    `;
    const searchDoc = parseHtmlDocument(searchHtml, 'https://www.amazon.fr/s?k=wingspan');
    const searchRes = ProfileEngine.extractPage(searchDoc, searchDoc.location.href, profilesDoc.profiles);
    assert.equal(searchRes.count, 1);
    assert.equal(searchRes.items[0].name, 'Wingspan');
    assert.equal(searchRes.items[0].external_id, 'B07PPHVY2C');
  });
});
