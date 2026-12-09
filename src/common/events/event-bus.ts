import { Global, Injectable, Logger, Module } from '@nestjs/common';
import type { DomainEvents } from '../contracts/order-events.contract';

type Handler<T> = (payload: T) => void | Promise<void>;

/**
 * In-process event bus. Publishing never blocks or throws: handlers run after the current call
 * stack, one at a time in publish order (so `order.paid` is never handled before the
 * `order.created` of the same order), and a failing handler is logged and skipped.
 *
 * It is the seam a message broker replaces once a subscriber moves into its own service; the
 * `publish`/`subscribe` signatures are what callers depend on, not this implementation.
 */
@Injectable()
export class EventBus {
  private readonly logger = new Logger(EventBus.name);
  private readonly handlers = new Map<string, Handler<unknown>[]>();
  private chain: Promise<void> = Promise.resolve();

  subscribe<K extends keyof DomainEvents>(
    name: K,
    handler: Handler<DomainEvents[K]>,
  ): void {
    const list = this.handlers.get(name) ?? [];
    list.push(handler as Handler<unknown>);
    this.handlers.set(name, list);
  }

  publish<K extends keyof DomainEvents>(name: K, payload: DomainEvents[K]): void {
    const list = this.handlers.get(name);
    if (!list?.length) return;
    for (const handler of list) {
      this.chain = this.chain
        .then(() => handler(payload))
        .catch((e) =>
          this.logger.warn(
            `handler of ${name} failed: ${e instanceof Error ? e.message : String(e)}`,
          ),
        );
    }
  }
}

@Global()
@Module({ providers: [EventBus], exports: [EventBus] })
export class EventBusModule {}
