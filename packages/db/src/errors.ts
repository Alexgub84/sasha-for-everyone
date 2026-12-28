/**
 * The error this package throws. It ends up in logs, so it carries what failed,
 * the error code and the constraint, and nothing else: no query, no parameter,
 * no text from the driver and no cause, all of which can hold a customer's
 * name, number or message, or the database password.
 */
export class DatabaseError extends Error {
  /** A Postgres code such as 23505, or a network one such as ECONNREFUSED. */
  readonly code: string | undefined;
  readonly constraint: string | undefined;

  constructor(operation: string, failure: unknown) {
    let code: string | undefined;
    let constraint: string | undefined;
    // The bottom of the cause chain is the driver's own error.
    for (let e = failure; e instanceof Error; e = e.cause) {
      const found = e as { code?: unknown; constraint_name?: unknown };
      if (typeof found.code === "string") code = found.code;
      if (typeof found.constraint_name === "string") {
        constraint = found.constraint_name;
      }
    }
    const details = [
      code ? `code ${code}${HINTS[code] ?? ""}` : "no error code",
      ...(constraint ? [`constraint ${constraint}`] : []),
    ];
    super(`${operation} failed (${details.join(", ")})`);
    this.name = "DatabaseError";
    this.code = code;
    this.constraint = constraint;
  }
}

const HINTS: Record<string, string> = {
  ECONNREFUSED: ": nothing is listening there",
  ENOTFOUND: ": no server by that name",
  CONNECT_TIMEOUT: ": the server did not answer in time",
  QUERY_TIMEOUT: ": the query was not answered in time",
  "28P01": ": wrong user or password",
  "3D000": ": no database by that name",
  "55P03": ": a lock was not free in time, is another migration running?",
};

/** Runs one read or write, so that a failure leaves as a `DatabaseError`. */
export async function guard<T>(
  operation: string,
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof DatabaseError) throw err;
    throw new DatabaseError(operation, err);
  }
}
