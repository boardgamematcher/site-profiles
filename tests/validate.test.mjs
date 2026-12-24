import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateRegistry } from '../runtime/validate.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

describe('validateRegistry', () => {
  it('passes on the real profiles.json and canary-urls.json with zero errors', () => {
    const profilesDoc = JSON.parse(readFileSync(resolve(ROOT, 'profiles.json'), 'utf8'));
    const canaryDoc = JSON.parse(readFileSync(resolve(ROOT, 'canary-urls.json'), 'utf8'));
    const report = validateRegistry(profilesDoc, canaryDoc);
    assert.equal(report.ok, true, JSON.stringify(report.errors, null, 2));
    assert.equal(report.errors.length, 0);
    assert.ok(report.manifestTargets.domains.length >= 60);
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
});
