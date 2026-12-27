import './profile-engine.js';

const ProfileEngine = globalThis.ProfileEngine;

export const {
  extractPage,
  matchProfile,
  deriveManifestDomains,
  countItems,
  cleanTitle,
  buildTitleVariants,
  detectIsExpansion,
  normalizeName,
  normalizeExactTitle,
  cleanGameTitle,
  normalizeGtin14,
  extractExternalId,
  extractGtinFromUrl,
  extractGtinsFromDoc,
  extractGtinFromDoc,
  collectPrimaryProductJsonLd,
  collectSingleProductJsonLd,
  extractDesignerFromDoc,
  extractPublisherFromDoc,
  extractSkuFromDoc,
  extractPlayerRangeFromDoc,
  extractJsonLdTitle,
  philibertProduct,
  walkPath,
  findReactReduxState,
} = ProfileEngine;

export default ProfileEngine;
