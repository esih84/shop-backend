import { normalizePersian } from '../../common/utils/persian-text';
import { ShippingMethod } from './entities/shipping-method.entity';

/** Whether a method's city list covers the given city (Persian-normalized match). */
function coversCity(method: ShippingMethod, city: string): boolean {
  const target = normalizePersian(city);
  if (!target) return false;
  return (method.cities ?? []).some((c) => normalizePersian(c) === target);
}

/**
 * Whether a method may ship from the given warehouse. `undefined` means origins are not in play
 * (warehouse inventory is off), so every method passes; an empty origin list means any warehouse.
 */
function coversOrigin(method: ShippingMethod, origin: string | null | undefined): boolean {
  if (origin === undefined) return true;
  const origins = method.originWarehouseIds ?? [];
  return origins.length === 0 || (!!origin && origins.includes(origin));
}

/**
 * The methods offered for a city (and, with warehouse inventory on, the warehouse the order ships
 * from), in display order.
 *
 * A method with an empty `cities` list is global. A city-scoped method that has `replacesGlobal`
 * set hides the global ones for that city — this is how the Mashhad courier replaces tipax/post
 * instead of being listed next to them. It only does so when it is itself offered, i.e. its
 * origin matches too: a Mashhad customer whose cart ships from Tehran keeps tipax/post.
 */
export function shippingMethodsFor(
  city: string,
  methods: ShippingMethod[],
  origin?: string | null,
): ShippingMethod[] {
  const active = methods.filter((m) => m.isActive && coversOrigin(m, origin));
  const cityScoped = active.filter(
    (m) => (m.cities ?? []).length > 0 && coversCity(m, city),
  );
  const global = active.filter((m) => (m.cities ?? []).length === 0);
  const list = cityScoped.some((m) => m.replacesGlobal)
    ? cityScoped
    : [...cityScoped, ...global];
  return list.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
  });
}
