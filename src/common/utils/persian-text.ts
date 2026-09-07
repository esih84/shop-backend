/**
 * Normalizes Persian text for comparison: unifies the Arabic/Persian letter
 * variants a keyboard may produce and drops the zero-width non-joiner and
 * spaces, so «بستان اباد» matches «بستان‌آباد».
 *
 * Used to match a shipping method's city list against the city stored on an
 * address, which may have been typed freely before the city picker existed.
 */
export function normalizePersian(value: string): string {
  return (value ?? '')
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[‌\s]/g, '');
}
