/**
 * What the bot already knows about the customer from a prior conversation,
 * threaded into the prompt by the handler (built from `IClientStore`). Both
 * fields optional — a customer may have given only a name so far.
 */
export interface KnownCustomer {
  name?: string;
  email?: string;
}

/** Contact details captured during a booking (book_meeting / update_my_meeting). */
export interface CapturedClientDetails {
  name?: string;
  email?: string;
}

/**
 * Collects the details a tool learned during one turn. The turn writes them to
 * the client store after the model has finished, never from inside a tool.
 * Several calls in one turn merge.
 */
export interface ClientDetailsRecorder {
  record(details: CapturedClientDetails): void;
  get(): CapturedClientDetails | undefined;
}

export function createClientDetailsRecorder(): ClientDetailsRecorder {
  let acc: CapturedClientDetails = {};
  return {
    record(details) {
      const name = details.name?.trim();
      const email = details.email?.trim();
      if (name) acc = { ...acc, name };
      if (email) acc = { ...acc, email };
    },
    get() {
      return acc.name === undefined && acc.email === undefined
        ? undefined
        : acc;
    },
  };
}

export interface CustomerMemoryServices extends Record<string, unknown> {
  /** Contact details already on file for the sender (from IClientStore). */
  knownCustomer?: KnownCustomer;
  /** ISO date of the event the sender signed up for. */
  eventDate?: string;
}
