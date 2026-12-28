const segmenter = new Intl.Segmenter();

/**
 * The longest start of `text` that fits in `max` without splitting a character
 * as a person sees it: an emoji of several parts, a letter with its mark.
 */
export function cut(text: string, max: number): string {
  let end = 0;
  for (const { segment } of segmenter.segment(text.slice(0, max + 2))) {
    if (end + segment.length > max) break;
    end += segment.length;
  }
  return text.slice(0, end);
}
