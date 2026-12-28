import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ProfileEngine from '../runtime/index.mjs';
import { filterCandidates } from '../scripts/check-live-shops.mjs';
import { sanitizeAmazonHtml, inspectAmazonHtml } from '../scripts/qa-amazon.mjs';
import { parseHtmlDocument } from './helpers/html-dom.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

describe('Frozen Amazon multi-locale corpus (>= 50 cases across 7 priority locales)', () => {
  it('covers all 7 priority locales and required page/product categories with >= 50 cases', () => {
    const corpus = JSON.parse(
      readFileSync(resolve(ROOT, 'fixtures/amazon-corpus.json'), 'utf8')
    );
    assert.ok(Array.isArray(corpus.cases), 'corpus.cases must be an array');
    assert.ok(
      corpus.cases.length >= 50,
      `Expected >= 50 corpus cases, got ${corpus.cases.length}`
    );

    const priorityLocales = [
      'amazon.fr',
      'amazon.com',
      'amazon.de',
      'amazon.es',
      'amazon.it',
      'amazon.co.uk',
      'amazon.ca',
    ];
    const coveredLocales = new Set(corpus.cases.map((c) => c.locale));
    for (const loc of priorityLocales) {
      assert.ok(coveredLocales.has(loc), `Missing priority locale ${loc} in frozen corpus`);
    }

    const categories = new Set(corpus.cases.map((c) => c.category));
    for (const required of [
      'pdp_game',
      'pdp_twister',
      'pdp_mobile',
      'pdp_expansion',
      'pdp_bundle',
      'pdp_accessory',
      'pdp_nongame',
      'search_grid',
    ]) {
      assert.ok(categories.has(required), `Missing category "${required}" in frozen corpus`);
    }
  });

  it('extracts expected identifiers & guardrails with zero false positives across the entire corpus', () => {
    const { profiles } = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));
    const corpus = JSON.parse(
      readFileSync(resolve(ROOT, 'fixtures/amazon-corpus.json'), 'utf8')
    );

    for (const c of corpus.cases) {
      const doc = parseHtmlDocument(c.html, c.url);
      const unfiltered = ProfileEngine.extractPage(doc, c.url, profiles, {
        filterAccessories: false,
      });
      assert.equal(
        unfiltered.profile?.name,
        c.expected.profileName,
        `${c.id}: profile mismatch`
      );

      if (c.page_type === 'product') {
        assert.equal(unfiltered.count, 1, `${c.id}: expected 1 unfiltered PDP item`);
        const item = unfiltered.items[0];
        assert.equal(item.external_id, c.expected.external_id, `${c.id}: external_id`);
        assert.equal(item.is_expansion, Boolean(c.expected.is_expansion), `${c.id}: is_expansion`);
        assert.equal(item.is_bundle, Boolean(c.expected.is_bundle), `${c.id}: is_bundle`);
        assert.equal(
          item.is_boardgame_category,
          c.expected.is_boardgame_category,
          `${c.id}: is_boardgame_category`
        );
        if (c.expected.is_accessory !== undefined) {
          assert.equal(Boolean(item.is_accessory), c.expected.is_accessory, `${c.id}: is_accessory`);
        }
        if (c.expected.gtins !== undefined) {
          assert.deepEqual(item.gtins, c.expected.gtins, `${c.id}: gtins`);
        }
        if (c.expected.sku !== undefined) {
          assert.equal(item.sku, c.expected.sku, `${c.id}: sku`);
        }
        if (c.expected.publisher !== undefined) {
          assert.equal(item.publisher, c.expected.publisher, `${c.id}: publisher`);
        }
        if (c.expected.expectFilteredOut) {
          const filtered = ProfileEngine.extractPage(doc, c.url, profiles, {
            filterAccessories: true,
          });
          assert.equal(filtered.count, 0, `${c.id}: must produce 0 items when filtered (0 FP)`);
          const candRes = filterCandidates(unfiltered.items, unfiltered.profile, new URL(c.url).hostname);
          assert.equal(candRes.candidates.length, 0, `${c.id}: filterCandidates must reject (0 FP)`);
        } else {
          const filtered = ProfileEngine.extractPage(doc, c.url, profiles, {
            filterAccessories: true,
          });
          assert.equal(filtered.count, 1, `${c.id}: valid game must survive filtering`);
          if (c.expected.cleanedName) {
            assert.equal(filtered.items[0].name, c.expected.cleanedName, `${c.id}: filtered name`);
          }
        }
      } else {
        // /s? search grid
        const filtered = ProfileEngine.extractPage(doc, c.url, profiles, {
          filterAccessories: true,
        });
        const actualNames = filtered.items.map((it) => it.name);
        assert.deepEqual(actualNames, c.expected.names, `${c.id}: filtered /s? names`);
        if (c.expected.external_ids) {
          assert.deepEqual(
            filtered.items.map((it) => it.external_id),
            c.expected.external_ids,
            `${c.id}: /s? external_ids`
          );
        }
        if (c.expected.expansionNames) {
          const exps = filtered.items.filter((it) => it.is_expansion).map((it) => it.name);
          assert.deepEqual(exps, c.expected.expansionNames, `${c.id}: /s? expansionNames`);
        }
        const candRes = filterCandidates(unfiltered.items, unfiltered.profile, new URL(c.url).hostname);
        for (const forbidden of c.expected.forbiddenNames || []) {
          assert.ok(
            !candRes.candidates.some((cand) => cand.cleanedName === forbidden || cand.rawName === forbidden),
            `${c.id}: forbidden item "${forbidden}" leaked into candidates`
          );
        }
      }
    }
  });
});

describe('qa:amazon sanitization & inspection helper', () => {
  it('strips tracking scripts, session query params, and account PII while keeping JSON-LD & specs', () => {
    const rawHtml = `
      <html>
        <head>
          <script>window.ue_sid = "123-secret-session";</script>
          <script type="application/ld+json">{"@type":"Product","name":"Azul"}</script>
          <style>.secret{color:red}</style>
        </head>
        <body>
          <div id="nav-link-accountList"><div><span>Bonjour Julien</span></div><span>(julien@example.com)</span></div>
          <div id="wayfinding-breadcrumbs_feature_div">Jeux et Jouets › Jeux de société</div>
          <a id="bylineInfo" href="/stores/Asmodee/page/123?ref_=ast_bln&qid=999">Visiter la boutique Asmodee</a>
          <span id="productTitle" data-csa-c-id="track-123" onclick="track()">Asmodee - Azul - Jeu de Société</span>
          <div id="detailBullets_feature_div">
            <ul>
              <li><span class="a-list-item"><span class="a-text-bold">EAN\u200f\u00a0:\u200e</span><span>0826956610106</span></span></li>
            </ul>
          </div>
        </body>
      </html>
    `;
    const sanitized = sanitizeAmazonHtml(rawHtml);
    assert.ok(!sanitized.includes('ue_sid'));
    assert.ok(!sanitized.includes('Bonjour Julien'));
    assert.ok(!sanitized.includes('julien@example.com'));
    assert.ok(!sanitized.includes('data-csa-c-id'));
    assert.ok(!sanitized.includes('onclick='));
    assert.ok(!sanitized.includes('qid=999'));
    assert.ok(sanitized.includes('application/ld+json'));
    assert.ok(sanitized.includes('0826956610106'));

    const summary = inspectAmazonHtml(sanitized, 'https://www.amazon.fr/dp/B07FCLL8JB');
    assert.equal(summary.profileName, 'Amazon Product Page');
    assert.equal(summary.filteredCount, 1);
    assert.deepEqual(summary.filteredNames, ['Azul']);
    assert.equal(summary.items[0].cleanedName, 'Azul');
    assert.equal(summary.items[0].external_id, 'B07FCLL8JB');
    assert.equal(summary.items[0].is_boardgame_category, true);
  });
});
