export function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+|\n{2,}/);
}
