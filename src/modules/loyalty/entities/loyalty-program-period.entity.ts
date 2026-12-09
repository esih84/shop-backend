import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

/**
 * A stretch of time the club was switched on. An order earns points only when it was paid
 * inside one, so switching the club off — and on again later — never credits the purchases made
 * while it was off. At most one period is open (`ended_at IS NULL`); a partial unique index
 * enforces it.
 */
@Entity('loyalty_program_periods')
export class LoyaltyProgramPeriod {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt?: Date | null;
}
