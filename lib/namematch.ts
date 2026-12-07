// Whether two names are plausibly the same business or person. The same rule is in the database (core.name_match, migration 055),
// and the same cases are tested in both places. It removes punctuation, case and endings like Ltd or Limited, then asks for the same words,
// or a shorter name of at least two words whose every word is in the longer one, which has no more than twice as many. One word must be identical.

const ENDINGS = new Set(["ltd", "limited", "nig", "nigeria", "enterprises", "enterprise", "company", "co", "plc", "and"]);

export function nameWords(name: string): string[] {
  const words = name.toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((word) => word && !ENDINGS.has(word));
  return [...new Set(words)].sort();
}

export function nameMatch(a: string, b: string): boolean {
  const x = nameWords(a);
  const y = nameWords(b);
  if (x.length === 0 || y.length === 0) return false;
  if (x.length === y.length && x.every((word, i) => word === y[i])) return true;
  const shared = x.filter((word) => y.includes(word)).length;
  const small = Math.min(x.length, y.length);
  const large = Math.max(x.length, y.length);
  return shared === small && small >= 2 && small * 2 >= large;
}
