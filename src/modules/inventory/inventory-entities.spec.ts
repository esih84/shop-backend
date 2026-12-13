import { servesCity } from './inventory.entities';

describe('servesCity', () => {
  it('an empty delivery area ships everywhere', () => {
    expect(servesCity({ serviceCities: [] }, 'شیراز')).toBe(true);
    expect(servesCity({ serviceCities: null }, 'شیراز')).toBe(true);
  });

  it('a scoped warehouse ships only to its cities', () => {
    expect(servesCity({ serviceCities: ['تهران'] }, 'تهران')).toBe(true);
    expect(servesCity({ serviceCities: ['تهران'] }, 'شیراز')).toBe(false);
  });

  it('an unknown city (no address yet) is not ruled out', () => {
    expect(servesCity({ serviceCities: ['تهران'] }, undefined)).toBe(true);
    expect(servesCity({ serviceCities: ['تهران'] }, '')).toBe(true);
  });
});
