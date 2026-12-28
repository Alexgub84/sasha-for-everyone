/**
 * Makes output safe to show: no keys, passwords, numbers, addresses, or words a
 * test sent as a customer.
 */
const PATTERNS = [
  /-----BEGIN[^-]+-----[\s\S]*?-----END[^-]+-----/g,
  /(?<=Bearer )\S+/g,
  // Base64, told from a plain word by a digit, a sign or a capital inside.
  /(?<=Basic )(?=[A-Za-z0-9+/]*(?:[0-9+/=]|[a-z][A-Z]))[A-Za-z0-9+/]{8,}={0,2}/g,
  /(?<=(?:password|passwd|pwd)=)[^\s&;"']+/gi,
  /(?<=:\/\/[^:/@\s]+:)[^@\s]+(?=@)/g,
  /[\w.+-]+(?:@|%40)[\w-]+(?:\.[\w-]+)+/g,
  // Shapes of keys and tokens.
  /\b(?:sk-[\w-]{8,}|whsec_[\w+/=-]{8,}|GOCSPX-[\w-]{8,}|EAA\w{12,}|ya29\.[\w-]{8,}|AIza[\w-]{20,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|\d{5,}:[\w-]{20,})/g,
  // Any long run of letters and digits together.
  /\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g,
];

// A phone number: 9 digits or more, however they are grouped. No upper limit, so
// that two numbers in a row cannot leave the end of the second in the open.
const NUMBER = /\+?\(?\d(?:[ .()/-]{0,2}\d){8,}/g;
// The wider gaps (" - ", a dash, "_", a non-breaking space) only after the way a
// phone number begins, so that ranges of prices stay readable.
const SPACED_NUMBER =
  /(?<![\d,])(?:\+|\(?(?=0|972))\(?\d(?:[ .()/_\u00a0\u202f\u2010-\u2015-]{0,3}\d){8,}/g;
// Dates are digits too. They are set aside while numbers are looked for.
const DATE =
  /(?<!\d)(?:(?:19|20)\d\d-[01]\d-[0-3]\d|[0-3]?\d[./][01]?\d[./](?:19|20)\d\d)(?!\d)/g;

/** A value as it is, and as JSON writes it, with or without other alphabets. */
function written(value: string): string[] {
  const json = JSON.stringify(value).slice(1, -1);
  const ascii = json.replace(
    /[\u0080-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
  return [value, json, ascii];
}

export function redact(
  text: string,
  secrets: string[],
  sent: string[] = []
): string {
  let safe = text;
  for (const value of [...secrets, ...sent]) {
    if (value.length < 3) continue;
    for (const form of written(value)) {
      safe = safe.replaceAll(form, "[hidden]");
    }
  }
  for (const pattern of PATTERNS) {
    safe = safe.replace(pattern, "[hidden]");
  }
  const dates: string[] = [];
  safe = safe.replace(DATE, (date) => `\0${dates.push(date) - 1}\0`);
  for (const pattern of [SPACED_NUMBER, NUMBER]) {
    safe = safe.replace(pattern, "[hidden]");
  }
  return safe.replace(/\0(\d+)\0/g, (_, i: string) => dates[Number(i)]!);
}
