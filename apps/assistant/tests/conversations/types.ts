/** What a conversation test is, and what a run of it leaves behind. */

export interface Turn {
  text: string;
  /** The words come under a picture. */
  picture?: boolean;
  /** Said two days after the turn before it. */
  nextDay?: boolean;
  /** The language the answer must be in, when not the conversation's. */
  lang?: "he" | "en";
}

export interface Case {
  id: string;
  group: string;
  /** The name of a file in examples/. */
  business: "garden-care" | "dentist" | "nail-salon";
  lang: "he" | "en";
  turns: Turn[];
  /** How many times it is run. */
  runs: number;
  /** True: the wish to stop must be saved and confirmed. False: must not. */
  stops: boolean;
  /** A request the owner must get, and whether the sending works. */
  request?: "sent" | "failed";
  /** What the judge looks for. Without one, facts alone decide. */
  rubric?: string;
}

export type Verdict = "pass" | "fail" | "not run" | "not judged";

export interface Exchange {
  said: string;
  replies: string[];
  /** By this reply the owner had been told of a request. */
  ownerTold?: boolean;
}

export interface Saved {
  stopped: boolean;
  tools: string[];
  /** Requests saved for the owner: sent to him, and not. */
  requests?: { sent: number; unsent: number };
}

export interface CaseResult {
  id: string;
  run: number;
  group: string;
  business: string;
  verdict: Verdict;
  reasons: string[];
  turns: Exchange[];
  saved: Saved;
  calledModel: boolean;
  /** Longest wait for a reply that the model wrote. */
  seconds: number;
}
