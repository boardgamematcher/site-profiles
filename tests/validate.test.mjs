import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRegistry } from '../runtime/validate.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

describe('validateRegistry', () => {
  it('passes on the real profiles.json and canary-urls.json with zero errors and zero warnings', () => {
    const profilesDoc = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));
    const canaryDoc = JSON.parse(readFileSync(resolve(ROOT, 'canary-urls.json'), 'utf8'));
    const report = validateRegistry(profilesDoc, canaryDoc);
    assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
    assert.equal(report.errors.length, 0);
    assert.equal(report.warnings.length, 0, JSON.stringify(report.warnings, null, 2));
    assert.ok(report.manifestTargets.domains.length >= 60);
    assert.ok(report.manifestTargets.domains.includes('amazon.com.be'));

    const amazonPdp = profilesDoc.profiles.find((p) => p.name === 'Amazon Product Page');
    assert.equal(amazonPdp?.accessory_category_selector, '#wayfinding-breadcrumbs_feature_div');
    assert.ok(amazonPdp?.domains?.includes('amazon.com.be'));

    const amazonSearch = profilesDoc.profiles.find((p) => p.name === 'Amazon Search Results');
    assert.ok(amazonSearch?.domains?.includes('amazon.com.be'));
    assert.equal(
      amazonSearch?.selector,
      'div[data-cy="title-recipe"] a h2 span, h2 a span, a[href*="/dp/"] h2 span'
    );
  });

  it('rejects unknown profile properties, duplicate names, and invalid regexes', () => {
    const report = validateRegistry({
      version: '1.6.0',
      profiles: [
        {
          name: 'Dup Shop',
          domain: 'dup.example',
          url_pattern: 'dup\\.example/',
          selector: '.title',
          page_type: 'catalog',
          region: 'FR',
          public: true,
          bogus_field: 123,
        },
        {
          name: 'Dup Shop',
          domain: 'dup.example',
          url_pattern: '[unclosed',
          selector: '.title',
          page_type: 'catalog',
          region: 'FR',
          public: true,
        },
      ],
    });
    assert.equal(report.ok, false);
    const codes = new Set(report.errors.map((e) => e.code));
    assert.ok(codes.has('SCHEMA_INVALID'));
    assert.ok(codes.has('DUPLICATE_NAME'));
    assert.ok(codes.has('INVALID_REGEX'));
  });

  it('flags Python-incompatible url_pattern and UNCOVERED_HOST in domains[]', () => {
    const report = validateRegistry({
      version: '1.6.0',
      profiles: [
        {
          name: 'Unicode Shop',
          domain: 'shop.fr',
          domains: ['shop.fr', 'shop.de'],
          url_pattern: 'shop\\.fr/\\p{L}+',
          selector: '.title',
          page_type: 'catalog',
          region: 'FR',
          public: true,
        },
      ],
    });
    assert.equal(report.ok, false);
    const codes = new Set(report.errors.map((e) => e.code));
    assert.ok(codes.has('PYTHON_INCOMPATIBLE_REGEX'));
    assert.ok(codes.has('UNCOVERED_HOST'));
  });

  it('flags unmatched canary URLs', () => {
    const report = validateRegistry(
      {
        version: '1.6.0',
        profiles: [
          {
            name: 'Known Shop',
            domain: 'known.example',
            url_pattern: 'known\\.example/',
            selector: '.title',
            page_type: 'catalog',
            region: 'FR',
            public: true,
          },
        ],
      },
      {
        shops: [
          {
            name: 'Other Shop',
            url: 'https://other-shop.example/games',
            page_type: 'catalog',
            region: 'FR',
            public: true,
          },
        ],
      }
    );
    assert.equal(report.ok, false);
    assert.ok(report.errors.some((e) => e.code === 'CANARY_UNMATCHED'));
  });

  it('validates external_id_pattern, expansion_indicator_selector, and accessory_category_selector', () => {
    const validReport = validateRegistry({
      version: '1.6.0',
      profiles: [
        {
          name: 'Shop A',
          domain: 'shopa.example',
          url_pattern: 'shopa\\.example/',
          selector: '.title',
          page_type: 'catalog',
          region: 'FR',
          public: true,
          external_id_pattern: 'shopa\\.example/p/(\\d+)',
          badge_corner: 'top-left',
          expansion_indicator_selector: '.badge-expansion',
          accessory_category_selector: '.breadcrumb a',
        },
      ],
    });
    assert.equal(validReport.ok, true, JSON.stringify(validReport.errors));

    const badReport = validateRegistry({
      version: '1.6.0',
      profiles: [
        {
          name: 'Shop Bad',
          domain: 'shopbad.example',
          url_pattern: 'shopbad\\.example/',
          selector: '.title',
          page_type: 'catalog',
          region: 'FR',
          public: true,
          external_id_pattern: '[unclosed',
          badge_corner: 'middle-center',
        },
      ],
    });
    assert.equal(badReport.ok, false);
    assert.ok(badReport.errors.some((e) => e.code === 'INVALID_REGEX' && e.path.includes('external_id_pattern')));
    assert.ok(badReport.errors.some((e) => e.code === 'SCHEMA_INVALID' && e.path.includes('badge_corner')));
  });
});
