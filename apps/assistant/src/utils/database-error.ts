import { guard } from "@sasha/db/errors";

/** Every method of a store, so that none can be added without the guard. */
export function guardAll<T extends object>(store: string, methods: T): T {
  return Object.fromEntries(
    Object.entries(methods).map(([name, method]) => [
      name,
      (...args: unknown[]) =>
        guard(`${store}.${name}`, async () =>
          (method as (...a: unknown[]) => unknown)(...args)
        ),
    ])
  ) as T;
}
