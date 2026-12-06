/**
 * Normalized key for matching place, county and state names across sources.
 * Shared by the Census boundary importer (stored as geo_boundaries.name_key) and
 * the service-area resolver, so both sides always produce identical keys.
 *
 * Lowercase, strip diacritics and apostrophes, turn other punctuation into spaces,
 * collapse spaces, and canonicalize the abbreviated words saint/sainte/mount/fort
 * to st/ste/mt/ft so "Saint Albans" matches the Census "St. Albans".
 */
const WORD_ALIASES = { saint: 'st', sainte: 'ste', mount: 'mt', fort: 'ft' }

/** @param {string} value */
export function normalizeGeoName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((word) => WORD_ALIASES[word] ?? word)
    .join(' ')
}
