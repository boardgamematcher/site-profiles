import './profile-engine.js';

const ProfileEngine = globalThis.ProfileEngine;

export const {
  extractPage,
  matchProfile,
  deriveManifestDomains,
  countItems,
  cleanTitle,
  buildTitleVariants,
  normalizeName,
  normalizeExactTitle,
  cleanGameTitle,
  normalizeGtin14,
  extractGtinFromUrl,
  extractGtinFromDoc,
  collectSingleProductJsonLd,
  extractDesignerFromDoc,
  extractPlayerRangeFromDoc,
  extractJsonLdTitle,
  philibertProduct,
  walkPath,
  findReactReduxState,
} = ProfileEngine;

export default ProfileEngine;
