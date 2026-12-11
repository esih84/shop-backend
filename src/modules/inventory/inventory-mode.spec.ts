import { byNearness, publicStock } from './inventory-mode';

describe('publicStock', () => {
  it('hides exact counts above the low threshold', () => {
    expect(publicStock(0)).toEqual({ level: 'out' });
    expect(publicStock(-2)).toEqual({ level: 'out' });
    expect(publicStock(2)).toEqual({ level: 'low', count: 2 });
    expect(publicStock(3)).toEqual({ level: 'low', count: 3 });
    expect(publicStock(40)).toEqual({ level: 'in_stock' });
  });
});

describe('byNearness', () => {
  const list = [
    { id: 'msh', city: 'مشهد', province: 'خراسان رضوی' },
    { id: 'isf', city: 'اصفهان', province: 'اصفهان' },
    { id: 'kas', city: 'کاشان', province: 'اصفهان' },
    { id: 'teh', city: 'تهران', province: 'تهران' },
  ];
  const ids = (city?: string, province?: string) => byNearness(list, city, province).map((w) => w.id);

  it('same city, then same province, then the rest in their own order', () => {
    expect(ids('کاشان', 'اصفهان')).toEqual(['kas', 'isf', 'msh', 'teh']);
    expect(ids('تهران', 'تهران')).toEqual(['teh', 'msh', 'isf', 'kas']);
  });

  it('keeps the given order without a destination', () => {
    expect(ids()).toEqual(['msh', 'isf', 'kas', 'teh']);
  });
});
