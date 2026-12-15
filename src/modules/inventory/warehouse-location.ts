import { BadRequestException } from '@nestjs/common';
import { PROVINCES, getCities } from '../locations/iran-locations';

const ALL_CITIES = new Set(PROVINCES.flatMap(p => p.cities));

/** A warehouse's city must be one the address pickers offer, or nearness matching never finds it. */
export function assertLocation(province?:string,city?:string) {
  if (province===undefined && city===undefined) return;
  if (!province || !city || !getCities(province).includes(city)) throw new BadRequestException('INVALID_WAREHOUSE_LOCATION');
}
/** Delivery cities, de-duplicated; each must be spelled as in the location list or it never matches an address. */
export function cleanServiceCities(cities?:string[]) {
  if (cities===undefined) return undefined;
  const unique=[...new Set(cities.map(c=>c.trim()).filter(Boolean))];
  if (unique.some(c=>!ALL_CITIES.has(c))) throw new BadRequestException('INVALID_SERVICE_CITY');
  return unique;
}
