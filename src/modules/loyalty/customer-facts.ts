import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

/** One paid order of a customer, as the club sees it. */
export interface PaidOrderFact {
  id: string;
  orderNumber: string | null;
  amount: number;
  paidAt: Date;
  /** Cancelled or refunded after it was paid. */
  voided: boolean;
}

/** Everything the club needs to know about a customer from outside its own tables. */
export interface CustomerFacts {
  /** Every order the customer has paid, oldest payment first. */
  paidOrders: PaidOrderFact[];
  firstPetAt: Date | null;
  firstName: string | null;
  lastName: string | null;
  birthDate: string | null;
}

const VOID_STATUSES = ['cancelled', 'refunded'];

/**
 * The single place the club reads tables it does not own (orders, pets, users). Everything else
 * in the module depends only on `CustomerFacts`, so when the club becomes its own service this
 * class is the one to swap for an API client; nothing in the rules changes.
 *
 * Read-only, plain SQL so no other module's entities are imported.
 */
@Injectable()
export class CustomerFactsReader {
  constructor(private readonly dataSource: DataSource) {}

  async read(userId: string, manager?: EntityManager): Promise<CustomerFacts> {
    const m = manager ?? this.dataSource.manager;
    const [orders, pets, users] = await Promise.all([
      m.query(
        `SELECT id, order_number, final_amount, paid_at, status
           FROM orders
          WHERE user_id = $1 AND paid_at IS NOT NULL
          ORDER BY paid_at ASC, id ASC`,
        [userId],
      ) as Promise<
        { id: string; order_number: string | null; final_amount: string; paid_at: Date; status: string }[]
      >,
      m.query(`SELECT MIN(created_at) AS first_at FROM pets WHERE user_id = $1`, [userId]) as Promise<
        { first_at: Date | null }[]
      >,
      m.query(
        `SELECT first_name, last_name, birth_date::text AS birth_date FROM users WHERE id = $1`,
        [userId],
      ) as Promise<{ first_name: string | null; last_name: string | null; birth_date: string | null }[]>,
    ]);

    return {
      paidOrders: orders.map((o) => ({
        id: o.id,
        orderNumber: o.order_number,
        amount: Number(o.final_amount),
        paidAt: new Date(o.paid_at),
        voided: VOID_STATUSES.includes(o.status),
      })),
      firstPetAt: pets[0]?.first_at ? new Date(pets[0].first_at) : null,
      firstName: users[0]?.first_name?.trim() || null,
      lastName: users[0]?.last_name?.trim() || null,
      birthDate: users[0]?.birth_date || null,
    };
  }
}

/** Paid, not cancelled orders of the customer, oldest payment first. */
export function activeOrders(facts: CustomerFacts): PaidOrderFact[] {
  return facts.paidOrders.filter((o) => !o.voided);
}

export function isProfileComplete(facts: CustomerFacts): boolean {
  return Boolean(facts.firstName && facts.lastName && facts.birthDate);
}
