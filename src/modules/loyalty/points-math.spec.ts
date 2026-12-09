import { addMonths, lotRemainingAfterGrant, planConsumption } from './points-math';

describe('lotRemainingAfterGrant', () => {
  it('keeps the whole grant when there is no debt', () => {
    expect(lotRemainingAfterGrant(0, 100)).toBe(100);
    expect(lotRemainingAfterGrant(40, 100)).toBe(100);
  });

  it('pays off a debt first', () => {
    expect(lotRemainingAfterGrant(-30, 100)).toBe(70);
  });

  it('leaves nothing when the debt is larger than the grant', () => {
    expect(lotRemainingAfterGrant(-150, 100)).toBe(0);
  });
});

describe('planConsumption', () => {
  const lots = [
    { id: 'a', remaining: 50 },
    { id: 'b', remaining: 0 },
    { id: 'c', remaining: 80 },
  ];

  it('takes from the first lots in order, skipping empty ones', () => {
    expect(planConsumption(lots, 70)).toEqual([
      { id: 'a', take: 50 },
      { id: 'c', take: 20 },
    ]);
  });

  it('stops when the lots run out', () => {
    expect(planConsumption(lots, 500)).toEqual([
      { id: 'a', take: 50 },
      { id: 'c', take: 80 },
    ]);
  });

  it('takes nothing for a zero amount', () => {
    expect(planConsumption(lots, 0)).toEqual([]);
  });
});

describe('addMonths', () => {
  it('adds whole months', () => {
    expect(addMonths(new Date('2026-01-15T10:00:00Z'), 12).toISOString()).toBe(
      '2027-01-15T10:00:00.000Z',
    );
  });

  it('clamps to the last day of a shorter month', () => {
    expect(addMonths(new Date('2026-01-31T00:00:00Z'), 1).toISOString()).toBe(
      '2026-02-28T00:00:00.000Z',
    );
  });
});
