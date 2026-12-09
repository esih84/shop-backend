import { readClubConfig } from './club-config';
import type { CustomerFacts, PaidOrderFact } from './customer-facts';
import {
  planSync,
  type HeldGrant,
  type PlannedAction,
  type PlannerInput,
} from './loyalty-sync.planner';

const WELCOME: HeldGrant = { key: 'gift:welcome', points: 50 };
const LAUNCH = new Date('2026-11-01T00:00:00Z');
const day = (n: number) => new Date(LAUNCH.getTime() + n * 24 * 60 * 60 * 1000);

const order = (id: string, paidDay: number, amount = 1_500_000, voided = false): PaidOrderFact => ({
  id,
  orderNumber: `PL-${id}`,
  amount,
  paidAt: day(paidDay),
  voided,
});

function facts(over: Partial<CustomerFacts> = {}): CustomerFacts {
  return {
    paidOrders: [],
    firstPetAt: null,
    firstName: null,
    lastName: null,
    birthDate: null,
    ...over,
  };
}

function input(over: Partial<PlannerInput> = {}): PlannerInput {
  return {
    config: readClubConfig({ 'club.enabled': true }),
    periods: [{ startedAt: LAUNCH, endedAt: null }],
    facts: facts(),
    heldGrants: [],
    checkoutSpends: [],
    giftsUnlocked: false,
    ...over,
  };
}

const grants = (actions: PlannedAction[]) =>
  actions.filter((a): a is Extract<PlannedAction, { kind: 'grant' }> => a.kind === 'grant');
const keys = (actions: PlannedAction[]) =>
  actions.map((a) => (a.kind === 'unlock' ? 'unlock' : `${a.kind}:${a.key}`));

describe('planSync', () => {
  it('gives a new member only the welcome gift, locked until a first order', () => {
    const plan = planSync(input());
    expect(keys(plan.actions)).toEqual(['grant:gift:welcome']);
    expect(grants(plan.actions)[0]).toMatchObject({ points: 50, locked: true });
  });

  it('credits a paid order, the first-purchase step, and unlocks the gifts', () => {
    const plan = planSync(
      input({
        facts: facts({ paidOrders: [order('o1', 2)] }),
        heldGrants: [{ key: 'gift:welcome', points: 50 }],
      }),
    );
    expect(keys(plan.actions)).toEqual(['grant:order:o1', 'grant:journey:v1:first', 'unlock']);
    expect(grants(plan.actions)[0].points).toBe(150); // 1.5M / 10k
    expect(plan).toMatchObject({ creditedOrders: 1, creditedAmount: 1_500_000 });
  });

  it('is idempotent: nothing to do once the grants are held', () => {
    const held: HeldGrant[] = [
      { key: 'gift:welcome', points: 50 },
      { key: 'order:o1', points: 150 },
      { key: 'journey:v1:first', points: 50, referenceId: '1' },
    ];
    const plan = planSync(
      input({ facts: facts({ paidOrders: [order('o1', 2)] }), heldGrants: held, giftsUnlocked: true }),
    );
    expect(plan.actions).toEqual([]);
  });

  it('does not credit orders paid before the club was switched on', () => {
    const plan = planSync(
      input({
        facts: facts({ paidOrders: [order('old', -10)] }),
        heldGrants: [{ key: 'gift:welcome', points: 50 }],
      }),
    );
    // No purchase points and no first-purchase step, but a buyer's gifts are never locked.
    expect(keys(plan.actions)).toEqual(['unlock']);
    expect(plan.creditedOrders).toBe(0);
  });

  it('does not credit orders paid while the club was off', () => {
    const plan = planSync(
      input({
        periods: [
          { startedAt: LAUNCH, endedAt: day(5) },
          { startedAt: day(10), endedAt: null },
        ],
        facts: facts({ paidOrders: [order('o1', 2), order('o2', 7), order('o3', 12)] }),
        heldGrants: [{ key: 'gift:welcome', points: 50 }],
        giftsUnlocked: true,
      }),
    );
    expect(keys(plan.actions)).toEqual([
      'grant:order:o1',
      'grant:order:o3',
      'grant:journey:v1:first',
      'grant:journey:v1:mid',
    ]);
  });

  it('takes back a cancelled order and the journey step it carried', () => {
    const held: HeldGrant[] = [
      WELCOME,
      { key: 'order:o1', points: 150 },
      { key: 'order:o2', points: 150 },
      { key: 'order:o3', points: 150 },
      { key: 'journey:v1:first', points: 50, referenceId: '1' },
      { key: 'journey:v1:mid', points: 100, referenceId: '3' },
    ];
    const plan = planSync(
      input({
        facts: facts({ paidOrders: [order('o1', 1), order('o2', 2), order('o3', 3, 1_500_000, true)] }),
        heldGrants: held,
        giftsUnlocked: true,
      }),
    );
    expect(keys(plan.actions)).toEqual(['reverse:order:o3', 'reverse:journey:v1:mid']);
    expect(plan.creditedOrders).toBe(2);
  });

  it('earns a reversed step again with the next order', () => {
    const plan = planSync(
      input({
        facts: facts({
          paidOrders: [order('o1', 1), order('o2', 2), order('o3', 3, 1_500_000, true), order('o4', 4)],
        }),
        heldGrants: [
          WELCOME,
          { key: 'order:o1', points: 150 },
          { key: 'order:o2', points: 150 },
          { key: 'journey:v1:first', points: 50, referenceId: '1' },
        ],
        giftsUnlocked: true,
      }),
    );
    expect(keys(plan.actions)).toEqual(['grant:order:o4', 'grant:journey:v1:mid']);
    expect(grants(plan.actions)[1]).toMatchObject({ orderId: 'o4', referenceId: '3' });
  });

  it('keeps a step earned under an older order count', () => {
    const config = readClubConfig({ 'club.enabled': true, 'club.journeyMidOrders': 4 });
    const plan = planSync(
      input({
        config,
        facts: facts({ paidOrders: [order('o1', 1), order('o2', 2), order('o3', 3)] }),
        heldGrants: [
          WELCOME,
          { key: 'order:o1', points: 150 },
          { key: 'order:o2', points: 150 },
          { key: 'order:o3', points: 150 },
          { key: 'journey:v1:first', points: 50, referenceId: '1' },
          { key: 'journey:v1:mid', points: 100, referenceId: '3' },
        ],
        giftsUnlocked: true,
      }),
    );
    expect(plan.actions).toEqual([]);
  });

  it('gives the pet and profile gifts once, and never takes them back', () => {
    const complete = facts({
      firstPetAt: day(1),
      firstName: 'سارا',
      lastName: 'احمدی',
      birthDate: '1990-01-01',
    });
    const first = planSync(input({ facts: complete, heldGrants: [{ key: 'gift:welcome', points: 50 }] }));
    expect(keys(first.actions)).toEqual(['grant:gift:profile', 'grant:gift:pet']);

    // The pet is gone and the profile emptied: the gifts stay.
    const later = planSync(
      input({
        heldGrants: [
          { key: 'gift:welcome', points: 50 },
          { key: 'gift:profile', points: 30 },
          { key: 'gift:pet', points: 30 },
        ],
      }),
    );
    expect(later.actions).toEqual([]);
  });

  it('gives no gifts while the club is off, but still takes back cancelled orders', () => {
    const plan = planSync(
      input({
        config: readClubConfig({ 'club.enabled': false }),
        facts: facts({ paidOrders: [order('o1', 1, 1_500_000, true)], firstPetAt: day(1) }),
        heldGrants: [{ key: 'order:o1', points: 150 }],
        giftsUnlocked: true,
      }),
    );
    expect(keys(plan.actions)).toEqual(['reverse:order:o1']);
  });

  it('returns points spent at checkout on a cancelled order, once', () => {
    const cancelled = facts({ paidOrders: [order('o1', 1, 900_000, true)] });
    const plan = planSync(
      input({ facts: cancelled, checkoutSpends: [{ orderId: 'o1', points: 200 }], giftsUnlocked: true,
        heldGrants: [{ key: 'gift:welcome', points: 50 }] }),
    );
    expect(keys(plan.actions)).toEqual(['grant:checkout-refund:o1']);
    expect(grants(plan.actions)[0]).toMatchObject({ points: 200, type: 'refund' });

    const again = planSync(
      input({
        facts: cancelled,
        checkoutSpends: [{ orderId: 'o1', points: 200 }],
        heldGrants: [
          { key: 'gift:welcome', points: 50 },
          { key: 'checkout-refund:o1', points: 200 },
        ],
        giftsUnlocked: true,
      }),
    );
    expect(again.actions).toEqual([]);
  });

  it('does not lock gifts when the panel turns the lock off', () => {
    const config = readClubConfig({ 'club.enabled': true, 'club.giftsLockedUntilFirstOrder': false });
    const plan = planSync(input({ config }));
    expect(grants(plan.actions)[0].locked).toBe(false);
    expect(keys(plan.actions)).toContain('unlock');
  });

  it('pays the steps again after the rule version is raised', () => {
    const config = readClubConfig({ 'club.enabled': true, 'club.ruleVersion': 2 });
    const plan = planSync(
      input({
        config,
        facts: facts({ paidOrders: [order('o1', 1)] }),
        heldGrants: [
          { key: 'gift:welcome', points: 50 },
          { key: 'order:o1', points: 150 },
          { key: 'journey:v1:first', points: 50, referenceId: '1' },
        ],
        giftsUnlocked: true,
      }),
    );
    expect(keys(plan.actions)).toEqual(['grant:journey:v2:first']);
  });
});
