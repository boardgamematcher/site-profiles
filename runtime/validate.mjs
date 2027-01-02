#!/usr/bin/env node
/**
 * Canonical validator for site-profiles (profiles.json + schema.json + canary-urls.json).
 * Node-only module — intentionally excluded from the browser runtime bundle.
 *
 * Usage:
 *   node runtime/validate.mjs [--profiles profiles.json] [--schema schema.json] [--canaries canary-urls.json]
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ProfileEngine from './index.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const VALID_PAGE_TYPES = new Set(['homepage', 'catalog', 'promos', 'product']);
const VALID_REGIONS = new Set(['FR', 'DE', 'PL', 'IT', 'US', 'UK', 'CA', 'EU', 'GLOBAL']);
const VALID_INSERT_POSITIONS = new Set(['beforebegin', 'afterbegin', 'beforeend', 'afterend']);
const VALID_FALLBACK_TYPES = new Set(['selector', 'json_ld', 'meta']);
const VALID_BADGE_CORNERS = new Set(['top-right', 'top-left', 'bottom-right', 'bottom-left']);

const ALLOWED_PROFILE_KEYS = new Set([
  'accessory_category_selector',
  'badge_corner',
  'bgg_id_selector',
  'card_selector',
  'catalog_badges',
  'data_source',
  'domain',
  'domains',
  'expansion_indicator_selector',
  'external_id_pattern',
  'filters',
  'image_in_previous_sibling',
  'image_selector',
  'name',
  'name_cleanup',
  'next_data',
  'page_type',
  'price_cleanup',
  'price_selector',
  'primary_selector',
  'product_overlay',
  'public',
  'region',
  'sale_price_selector',
  'selector',
  'threshold',
  'url_pattern',
  'wildcard_subdomains',
]);

function checkRegex(pattern, path, errors, { pythonCompat = false, flags = 'i' } = {}) {
  if (typeof pattern !== 'string' || !pattern) {
    errors.push({ code: 'INVALID_REGEX', path, message: 'Regex pattern must be a non-empty string' });
    return null;
  }
  let compiled = null;
  try {
    compiled = new RegExp(pattern, flags);
  } catch (err) {
    errors.push({ code: 'INVALID_REGEX', path, message: `Invalid JS RegExp: ${err.message}` });
    return null;
  }
  if (pythonCompat && /\\p\{|\\P\{/.test(pattern)) {
    errors.push({
      code: 'PYTHON_INCOMPATIBLE_REGEX',
      path,
      message: 'url_pattern uses ECMAScript \\p{...} Unicode property escapes unsupported by Python stdlib re',
    });
  }
  return compiled;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Verify that a profile's url_pattern actually covers each declared domain in domains[].
 * Strategy: if a sample URL for profile.domain is available (from canaryUrls), swap its host
 * with each declared domain and test url_pattern. Otherwise verify the pattern text references
 * each domain or its TLD suffix.
 */
function checkDomainCoverage(profile, urlRegex, path, errors, canaryUrls = []) {
  if (!Array.isArray(profile.domains) || profile.domains.length === 0) return;

  const primary = String(profile.domain || '').toLowerCase();
  const normalizedDomains = profile.domains.map((d) => String(d).toLowerCase());

  if (primary && !normalizedDomains.includes(primary)) {
    errors.push({
      code: 'UNCOVERED_HOST',
      path: `${path}.domains`,
      message: `Primary domain "${primary}" must be included in domains[]`,
    });
  }

  if (!urlRegex) return;

  // Find a matching canary URL for this profile to use as a real path template.
  const matchingCanary = canaryUrls.find((u) => urlRegex.test(u));

  for (const host of normalizedDomains) {
    if (matchingCanary) {
      try {
        const parsed = new URL(matchingCanary);
        const swapped = new URL(matchingCanary);
        const hadWww = /^www\./i.test(parsed.hostname);
        swapped.hostname = hadWww ? `www.${host}` : host;
        if (urlRegex.test(swapped.href) || urlRegex.test(`https://${host}${parsed.pathname}${parsed.search}`)) {
          continue;
        }
        // Subdomain-scoped hosts (e.g., fr.veepee.be, es.privalia.com)
        if (
          profile.wildcard_subdomains &&
          ['fr', 'nl', 'es', 'it', 'de', 'www'].some((sub) =>
            urlRegex.test(`https://${sub}.${host}${parsed.pathname}${parsed.search}`)
          )
        ) {
          continue;
        }
      } catch {
        // fall through to synthetic probe
      }
    }

    // Synthetic probe for common paths across shops
    const probes = [
      `https://www.${host}/`,
      `https://${host}/`,
      `https://www.${host}/s?k=wingspan`,
      `https://www.${host}/gp/bestsellers`,
      `https://www.${host}/dp/B077MZ2MPW`,
      `https://www.${host}/en-fr/products/wingspan`,
      `https://www.${host}/product/wingspan`,
      `https://www.${host}/fr/catalog/123`,
      `https://fr.${host}/fr/catalog/123`,
      `https://es.${host}/es/catalog/123`,
    ];
    if (probes.some((u) => urlRegex.test(u))) continue;

    // Last resort: check if the literal domain or its TLD appears inside url_pattern
    const pat = String(profile.url_pattern || '');
    const tld = host.split('.').slice(1).join('.');
    if (new RegExp(escapeRegExp(host), 'i').test(pat) || (tld && pat.includes(tld.replace(/\./g, '\\.')))) {
      continue;
    }

    errors.push({
      code: 'UNCOVERED_HOST',
      path: `${path}.domains`,
      message: `Declared domain "${host}" is not matched by url_pattern "${profile.url_pattern}"`,
    });
  }
}

export function validateRegistry(profilesDoc, canaryDoc = null, options = {}) {
  const errors = [];
  const warnings = [];
  const checkPythonRegexCompat = options.checkPythonRegexCompat !== false;

  if (!profilesDoc || typeof profilesDoc !== 'object' || Array.isArray(profilesDoc)) {
    errors.push({ code: 'SCHEMA_INVALID', path: '$', message: 'profiles.json root must be an object' });
    return { ok: false, errors, warnings };
  }

  if (typeof profilesDoc.version !== 'string' || !profilesDoc.version.trim()) {
    errors.push({ code: 'SCHEMA_INVALID', path: '$.version', message: 'Missing or invalid version string' });
  }

  if (!Array.isArray(profilesDoc.profiles)) {
    errors.push({ code: 'SCHEMA_INVALID', path: '$.profiles', message: 'profiles must be an array' });
    return { ok: false, errors, warnings };
  }

  const canaryUrlList = Array.isArray(canaryDoc?.shops)
    ? canaryDoc.shops.map((s) => s?.url).filter(Boolean)
    : [];

  const seenNames = new Set();

  for (let i = 0; i < profilesDoc.profiles.length; i++) {
    const p = profilesDoc.profiles[i];
    const path = `$.profiles[${i}]`;

    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      errors.push({ code: 'SCHEMA_INVALID', path, message: 'Profile must be an object' });
      continue;
    }

    for (const key of Object.keys(p)) {
      if (!ALLOWED_PROFILE_KEYS.has(key)) {
        errors.push({
          code: 'SCHEMA_INVALID',
          path: `${path}.${key}`,
          message: `Unknown profile property "${key}" (not declared in schema.json)`,
        });
      }
    }

    for (const req of ['name', 'domain', 'url_pattern']) {
      if (typeof p[req] !== 'string' || !p[req].trim()) {
        errors.push({ code: 'SCHEMA_INVALID', path: `${path}.${req}`, message: `Missing required string "${req}"` });
      }
    }

    if (typeof p.name === 'string' && p.name.trim()) {
      if (seenNames.has(p.name)) {
        errors.push({ code: 'DUPLICATE_NAME', path: `${path}.name`, message: `Duplicate profile name "${p.name}"` });
      }
      seenNames.add(p.name);
    }

    if (!VALID_PAGE_TYPES.has(p.page_type)) {
      errors.push({
        code: 'SCHEMA_INVALID',
        path: `${path}.page_type`,
        message: `Invalid page_type ${JSON.stringify(p.page_type)}`,
      });
    }

    if (!VALID_REGIONS.has(p.region)) {
      errors.push({
        code: 'SCHEMA_INVALID',
        path: `${path}.region`,
        message: `Invalid region ${JSON.stringify(p.region)}`,
      });
    }

    if (typeof p.public !== 'boolean') {
      errors.push({
        code: 'SCHEMA_INVALID',
        path: `${path}.public`,
        message: 'public must be a boolean',
      });
    }

    if (p.data_source === 'next_data') {
      if (!p.next_data || typeof p.next_data !== 'object' || !p.next_data.items_path) {
        errors.push({
          code: 'SCHEMA_INVALID',
          path: `${path}.next_data.items_path`,
          message: 'data_source="next_data" requires next_data.items_path',
        });
      }
      if (p.next_data?.name_cleanup) {
        if (p.next_data.name_cleanup.strip_prefix_pattern) {
          checkRegex(p.next_data.name_cleanup.strip_prefix_pattern, `${path}.next_data.name_cleanup.strip_prefix_pattern`, errors);
        }
        if (p.next_data.name_cleanup.strip_suffix_pattern) {
          checkRegex(p.next_data.name_cleanup.strip_suffix_pattern, `${path}.next_data.name_cleanup.strip_suffix_pattern`, errors);
        }
      }
    } else if (p.data_source !== undefined) {
      errors.push({
        code: 'SCHEMA_INVALID',
        path: `${path}.data_source`,
        message: `Unknown data_source ${JSON.stringify(p.data_source)}`,
      });
    } else if (typeof p.selector !== 'string' || !p.selector.trim()) {
      errors.push({
        code: 'SCHEMA_INVALID',
        path: `${path}.selector`,
        message: 'DOM profile requires non-empty selector',
      });
    }

    const urlRegex = checkRegex(p.url_pattern, `${path}.url_pattern`, errors, {
      pythonCompat: checkPythonRegexCompat && p.data_source !== 'next_data',
    });

    if (p.domains !== undefined) {
      if (!Array.isArray(p.domains) || p.domains.length === 0) {
        errors.push({ code: 'SCHEMA_INVALID', path: `${path}.domains`, message: 'domains must be a non-empty array of strings' });
      } else {
        const uniq = new Set();
        for (let j = 0; j < p.domains.length; j++) {
          const d = p.domains[j];
          if (typeof d !== 'string' || !d.trim()) {
            errors.push({ code: 'SCHEMA_INVALID', path: `${path}.domains[${j}]`, message: 'domain must be a non-empty string' });
          } else if (uniq.has(d.toLowerCase())) {
            errors.push({ code: 'SCHEMA_INVALID', path: `${path}.domains[${j}]`, message: `Duplicate domain "${d}"` });
          } else {
            uniq.add(d.toLowerCase());
          }
        }
        checkDomainCoverage(p, urlRegex, path, errors, canaryUrlList);
      }
    }

    if (p.wildcard_subdomains !== undefined && typeof p.wildcard_subdomains !== 'boolean') {
      errors.push({ code: 'SCHEMA_INVALID', path: `${path}.wildcard_subdomains`, message: 'wildcard_subdomains must be boolean' });
    }

    if (p.threshold !== undefined && (typeof p.threshold !== 'number' || p.threshold < 0 || p.threshold > 1)) {
      errors.push({ code: 'SCHEMA_INVALID', path: `${path}.threshold`, message: 'threshold must be a number between 0 and 1' });
    }

    if (p.external_id_pattern !== undefined) {
      checkRegex(p.external_id_pattern, `${path}.external_id_pattern`, errors);
    }

    if (p.badge_corner !== undefined && !VALID_BADGE_CORNERS.has(p.badge_corner)) {
      errors.push({
        code: 'SCHEMA_INVALID',
        path: `${path}.badge_corner`,
        message: `Invalid badge_corner ${JSON.stringify(p.badge_corner)}`,
      });
    }

    for (const selKey of ['expansion_indicator_selector', 'accessory_category_selector']) {
      if (p[selKey] !== undefined && (typeof p[selKey] !== 'string' || !p[selKey].trim())) {
        errors.push({
          code: 'SCHEMA_INVALID',
          path: `${path}.${selKey}`,
          message: `${selKey} must be a non-empty string`,
        });
      }
    }

    if (p.name_cleanup) {
      if (p.name_cleanup.strip_prefix_pattern) {
        checkRegex(p.name_cleanup.strip_prefix_pattern, `${path}.name_cleanup.strip_prefix_pattern`, errors);
      }
      if (p.name_cleanup.strip_suffix_pattern) {
        checkRegex(p.name_cleanup.strip_suffix_pattern, `${path}.name_cleanup.strip_suffix_pattern`, errors);
      }
    }

    if (p.price_cleanup) {
      if (p.price_cleanup.strip_prefix_pattern) {
        checkRegex(p.price_cleanup.strip_prefix_pattern, `${path}.price_cleanup.strip_prefix_pattern`, errors);
      }
      if (p.price_cleanup.strip_suffix_pattern) {
        checkRegex(p.price_cleanup.strip_suffix_pattern, `${path}.price_cleanup.strip_suffix_pattern`, errors);
      }
    }

    if (p.filters) {
      for (const [k, list] of [['exclude', p.filters.exclude], ['include', p.filters.include]]) {
        if (list == null) continue;
        if (!Array.isArray(list)) {
          errors.push({ code: 'SCHEMA_INVALID', path: `${path}.filters.${k}`, message: `filters.${k} must be an array` });
          continue;
        }
        list.forEach((pat, idx) => checkRegex(pat, `${path}.filters.${k}[${idx}]`, errors));
      }
    }

    if (p.product_overlay) {
      if (
        p.product_overlay.insert_position !== undefined &&
        !VALID_INSERT_POSITIONS.has(p.product_overlay.insert_position)
      ) {
        errors.push({
          code: 'SCHEMA_INVALID',
          path: `${path}.product_overlay.insert_position`,
          message: `Invalid insert_position ${JSON.stringify(p.product_overlay.insert_position)}`,
        });
      }
      if (Array.isArray(p.product_overlay.title_fallbacks)) {
        p.product_overlay.title_fallbacks.forEach((fb, idx) => {
          if (typeof fb === 'string') return;
          if (!fb || typeof fb !== 'object') {
            errors.push({
              code: 'SCHEMA_INVALID',
              path: `${path}.product_overlay.title_fallbacks[${idx}]`,
              message: 'title_fallback must be a string or object',
            });
            return;
          }
          if (fb.type !== undefined && !VALID_FALLBACK_TYPES.has(fb.type)) {
            errors.push({
              code: 'SCHEMA_INVALID',
              path: `${path}.product_overlay.title_fallbacks[${idx}].type`,
              message: `Invalid fallback type ${JSON.stringify(fb.type)}`,
            });
          }
          if (fb.strip_prefix_pattern) {
            checkRegex(fb.strip_prefix_pattern, `${path}.product_overlay.title_fallbacks[${idx}].strip_prefix_pattern`, errors, {
              flags: fb.flags || 'i',
            });
          }
          if (fb.strip_suffix_pattern) {
            checkRegex(fb.strip_suffix_pattern, `${path}.product_overlay.title_fallbacks[${idx}].strip_suffix_pattern`, errors, {
              flags: fb.flags || 'i',
            });
          }
        });
      }
    }
  }

  if (canaryDoc != null) {
    if (!canaryDoc || typeof canaryDoc !== 'object' || !Array.isArray(canaryDoc.shops)) {
      errors.push({ code: 'SCHEMA_INVALID', path: '$.canary.shops', message: 'canary-urls.json must contain a shops[] array' });
    } else {
      for (let i = 0; i < canaryDoc.shops.length; i++) {
        const s = canaryDoc.shops[i];
        const path = `$.canary.shops[${i}]`;
        for (const req of ['name', 'url']) {
          if (typeof s?.[req] !== 'string' || !s[req].trim()) {
            errors.push({ code: 'SCHEMA_INVALID', path: `${path}.${req}`, message: `Canary missing "${req}"` });
          }
        }
        if (!VALID_PAGE_TYPES.has(s?.page_type)) {
          errors.push({ code: 'SCHEMA_INVALID', path: `${path}.page_type`, message: `Invalid canary page_type ${JSON.stringify(s?.page_type)}` });
        }
        if (!VALID_REGIONS.has(s?.region)) {
          errors.push({ code: 'SCHEMA_INVALID', path: `${path}.region`, message: `Invalid canary region ${JSON.stringify(s?.region)}` });
        }
        if (typeof s?.public !== 'boolean') {
          errors.push({ code: 'SCHEMA_INVALID', path: `${path}.public`, message: 'Canary public must be boolean' });
        }
        if (typeof s?.url === 'string' && s.url) {
          const matched = ProfileEngine.matchProfile(profilesDoc.profiles, s.url);
          if (!matched) {
            errors.push({
              code: 'CANARY_UNMATCHED',
              path: `${path}.url`,
              message: `Canary "${s.name}" (${s.url}) does not match any profile in profiles.json`,
            });
          } else if (matched.page_type && s.page_type && matched.page_type !== s.page_type) {
            warnings.push({
              code: 'CANARY_META_MISMATCH',
              path: `${path}.page_type`,
              message: `Canary "${s.name}" has page_type="${s.page_type}" but matched "${matched.name}" (${matched.page_type})`,
            });
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    manifestTargets: ProfileEngine.deriveManifestDomains(profilesDoc.profiles),
  };
}

function findSiblingWebSchema() {
  const candidates = [
    resolve(ROOT, '../web/src/boardgamematcher/data/schema.json'),
    resolve(ROOT, '../../web/src/boardgamematcher/data/schema.json'),
  ];
  return candidates.find((p) => existsSync(p)) || null;
}

function checkWebSchemaParity(localSchemaPath, webSchemaPath) {
  if (!webSchemaPath || !existsSync(localSchemaPath) || !existsSync(webSchemaPath)) {
    return [];
  }
  const localSchema = JSON.parse(readFileSync(localSchemaPath, 'utf8'));
  const webSchema = JSON.parse(readFileSync(webSchemaPath, 'utf8'));
  const localProps = Object.keys(localSchema?.properties?.profiles?.items?.properties || {});
  const webProps = new Set(Object.keys(webSchema?.properties?.profiles?.items?.properties || {}));
  return localProps.filter((k) => !webProps.has(k));
}

function parseCliArgs(argv) {
  const out = {
    profiles: resolve(ROOT, 'profiles.json'),
    schema: resolve(ROOT, 'schema.json'),
    canaries: resolve(ROOT, 'canary-urls.json'),
    noCanaries: false,
    strictWebSchema: false,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--profiles' && argv[i + 1]) out.profiles = resolve(argv[++i]);
    else if (argv[i] === '--schema' && argv[i + 1]) out.schema = resolve(argv[++i]);
    else if (argv[i] === '--canaries' && argv[i + 1]) out.canaries = resolve(argv[++i]);
    else if (argv[i] === '--no-canaries') out.noCanaries = true;
    else if (argv[i] === '--strict-web-schema') out.strictWebSchema = true;
  }
  return out;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  const args = parseCliArgs(process.argv.slice(2));
  const profilesDoc = JSON.parse(readFileSync(args.profiles, 'utf8'));
  const canaryDoc = args.noCanaries ? null : JSON.parse(readFileSync(args.canaries, 'utf8'));
  const report = validateRegistry(profilesDoc, canaryDoc);

  const webSchemaPath = findSiblingWebSchema();
  const missingInWeb = checkWebSchemaParity(args.schema, webSchemaPath);
  if (missingInWeb.length > 0) {
    const msg = `schema.json declares properties missing from sibling web/src/boardgamematcher/data/schema.json: ${missingInWeb.join(', ')}. Update and deploy web first or Sync profiles.json to BGM web will return HTTP 422.`;
    if (args.strictWebSchema) {
      report.errors.push({ code: 'WEB_SCHEMA_DRIFT', path: 'schema.json', message: msg });
      report.ok = false;
    } else {
      report.warnings.push({ code: 'WEB_SCHEMA_DRIFT', path: 'schema.json', message: msg });
    }
  }

  for (const w of report.warnings) {
    console.warn(`WARN [${w.code}] ${w.path}: ${w.message}`);
  }
  if (!report.ok) {
    for (const e of report.errors) {
      console.error(`FAIL [${e.code}] ${e.path}: ${e.message}`);
    }
    process.exit(1);
  }
  const canaryCount = canaryDoc?.shops?.length ?? 0;
  console.log(
    `OK: ${profilesDoc.profiles.length} profiles, ${canaryCount} canary URLs, ${report.manifestTargets.domains.length} domains validated.`
  );
}
