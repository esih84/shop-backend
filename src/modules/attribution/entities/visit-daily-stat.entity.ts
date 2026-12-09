import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Visit counters per Tehran day, channel and campaign — what the reports read, so a report over a
 * year sums a few thousand rows instead of scanning every visit. Incremented in the same flush
 * that writes the raw visits, and kept when old raw visits are purged.
 */
@Entity('visit_daily_stats')
export class VisitDailyStat {
  @PrimaryColumn({ type: 'date' })
  day: string;

  @PrimaryColumn({ type: 'varchar', length: 32 })
  channel: string;

  /** Empty string, not null, when the visit had no campaign: part of the primary key. */
  @PrimaryColumn({ type: 'varchar', length: 100, default: '' })
  campaign: string;

  @Column({ type: 'int', default: 0 })
  visits: number;
}
