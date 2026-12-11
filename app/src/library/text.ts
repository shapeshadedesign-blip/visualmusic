/** Letters that do not decompose into a base letter and a mark, folded by hand. */
const FOLD: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ł: 'l', ð: 'd', þ: 'th', ı: 'i' };
const FOLD_PATTERN = /[ßæœøđłðþı]/g;

/** Names longer than this are cut before any work is done on them; no artist or genre name is near it. */
export const MAX_NAME_LENGTH = 200;

/**
 * Case, accent and punctuation folding shared by artist and genre matching. Accents are removed from Latin
 * letters only, so Japanese voicing marks and similar are left alone. "&" and "+" read as "and"; apostrophes and
 * dots vanish ("R.E.M." and "Guns N' Roses" match however they are typed); other punctuation becomes a space.
 */
export function foldText(raw: string): string {
  const cut = raw.length > MAX_NAME_LENGTH ? raw.slice(0, MAX_NAME_LENGTH) : raw;
  return cut
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(FOLD_PATTERN, (c) => FOLD[c] ?? c)
    .replace(/[&+]/g, ' and ')
    .replace(/['’‘`´.]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
