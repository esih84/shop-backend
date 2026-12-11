import { shippingMethodsFor } from './shipping-methods.util';
import { ShippingMethod } from './entities/shipping-method.entity';

const TEHRAN_WH = 'a0000000-0000-4000-8000-000000000001';
const MASHHAD_WH = 'a0000000-0000-4000-8000-000000000002';

function method(m: Partial<ShippingMethod> & Pick<ShippingMethod, 'slug'>): ShippingMethod {
  return {
    id: m.slug,
    label: m.slug,
    isActive: true,
    cities: [],
    replacesGlobal: false,
    requiresAddress: true,
    originWarehouseIds: [],
    order: 0,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...m,
  } as ShippingMethod;
}

const METHODS = [
  method({ slug: 'post', order: 1 }),
  method({ slug: 'freight', order: 2, requiresAddress: false }),
  method({ slug: 'tehran-courier', order: 0, cities: ['تهران'], replacesGlobal: true, originWarehouseIds: [TEHRAN_WH] }),
  method({ slug: 'courier', order: 3, cities: ['مشهد'], replacesGlobal: true, originWarehouseIds: [MASHHAD_WH] }),
];
const slugs = (city: string, origin?: string | null) => shippingMethodsFor(city, METHODS, origin).map((m) => m.slug);

describe('shippingMethodsFor with origin warehouses', () => {
  it('Tehran customer, Tehran warehouse: only the Tehran courier', () => {
    expect(slugs('تهران', TEHRAN_WH)).toEqual(['tehran-courier']);
  });

  it('Tehran customer, Mashhad warehouse: post and freight, no courier', () => {
    expect(slugs('تهران', MASHHAD_WH)).toEqual(['post', 'freight']);
  });

  it('Mashhad customer, Tehran warehouse: the Mashhad courier no longer hides post', () => {
    expect(slugs('مشهد', TEHRAN_WH)).toEqual(['post', 'freight']);
  });

  it('another city: the global methods only', () => {
    expect(slugs('شیراز', TEHRAN_WH)).toEqual(['post', 'freight']);
  });

  it('warehouse not chosen yet: no origin-scoped method', () => {
    expect(slugs('تهران', null)).toEqual(['post', 'freight']);
  });

  it('warehouses off (origin undefined): behaves as before, by city only', () => {
    expect(slugs('تهران')).toEqual(['tehran-courier']);
    expect(slugs('مشهد')).toEqual(['courier']);
  });
});
