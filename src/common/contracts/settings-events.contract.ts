/**
 * Published by the settings module after a write is committed, so a module that keeps its own
 * state per setting (the customer club records when it was switched on and off) learns of the
 * change without polling. Carries keys only: subscribers read the values back through
 * `SettingsService.getFlat()`, which is already fresh by the time the event is handled.
 */

export const SETTINGS_CHANGED = 'settings.changed';

export interface SettingsChangedEvent {
  /** The keys written or reset; `null` when every setting was reset at once. */
  keys: string[] | null;
  at: Date;
}
