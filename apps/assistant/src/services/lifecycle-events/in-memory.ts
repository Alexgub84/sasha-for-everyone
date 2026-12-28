import type {
  LifecycleEmitter,
  LifecycleEmitterOptions,
  LifecycleEvent,
  LifecycleEventType,
  LifecycleListener,
} from "./types.js";
import { safeError } from "../../utils/safe-error.js";

export function createInMemoryLifecycleEmitter(
  opts: LifecycleEmitterOptions
): LifecycleEmitter {
  const { log } = opts;
  const listeners = new Map<LifecycleEventType, LifecycleListener[]>();
  let pending: Promise<unknown>[] = [];

  return {
    emit(event: LifecycleEvent) {
      const handlers = listeners.get(event.type);
      if (!handlers || handlers.length === 0) return;
      for (const handler of handlers) {
        let result: void | Promise<void>;
        try {
          result = (handler as LifecycleListener)(event);
        } catch (err) {
          log.warn(
            { error: safeError(err), eventType: event.type },
            "lifecycle listener threw"
          );
          continue;
        }
        if (result && typeof (result as Promise<void>).then === "function") {
          pending.push(
            (result as Promise<void>).catch((err) => {
              log.warn(
                { error: safeError(err), eventType: event.type },
                "lifecycle listener rejected"
              );
            })
          );
        }
      }
    },

    on<T extends LifecycleEventType>(
      type: T,
      listener: LifecycleListener<T>
    ): void {
      const existing = listeners.get(type) ?? [];
      existing.push(listener as unknown as LifecycleListener);
      listeners.set(type, existing);
    },

    async drain(): Promise<void> {
      if (pending.length === 0) return;
      const inFlight = pending;
      pending = [];
      await Promise.allSettled(inFlight);
    },
  };
}
