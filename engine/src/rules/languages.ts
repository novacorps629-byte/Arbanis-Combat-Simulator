/**
 * What a stat block says about languages, for the verses of the College of the Cant (our addition):
 * who can speak a trigger line, and who understands one.
 */

/** What it says of a creature that doesn't speak the language. */
const MUTE = /\bunderstands\b/i;
/** "All", "any language", or others that the stat block doesn't name. */
const ANY = /^all\b|\bany\b|\bother languages?\b/i;

/** Its languages, part by part, without telepathy. */
export const languageParts = (text: string): string[] =>
  text
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x && !/^(none|telepathy\b.*)$/i.test(x));

/** Whether it speaks any language at all. */
export const canSpeak = (text: string): boolean => languageParts(text).some((x) => !MUTE.test(x));

/** Whether it speaks one of these languages (by id), or with `heard` only has to understand one. */
export const sharesLanguage = (known: readonly string[], text: string, heard = false): boolean =>
  languageParts(text)
    .filter((x) => heard || !MUTE.test(x))
    .some(
      (x) =>
        ANY.test(x) ||
        known.some((id) => new RegExp(`\\b${id.replaceAll("-", " ")}\\b`, "i").test(x)),
    );
