/** Letters that Unicode decomposition leaves alone but that people write without the stroke or ligature. */
const FOLD: Record<string, string> = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ı: 'i', ħ: 'h' };

/**
 * The key two spellings of an artist name share: Unicode NFKD with the Latin accents stripped, lower case,
 * "&" as "and", apostrophes and full stops dropped ("D.M.C." is "dmc", "N'" is "n"), every other punctuation mark
 * a space, spaces collapsed, and a leading "the" dropped (unless nothing would be left).
 * A name made only of punctuation ("!!!") keeps its lower-cased form so it still matches itself.
 */
export function normaliseName(raw: string): string {
  let s = raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[øæœßđðþłıħ]/g, (c) => FOLD[c] ?? c)
    .replace(/&/g, ' and ')
    .replace(/['’‘`´.]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (s === '') return raw.normalize('NFKD').toLowerCase().replace(/\s+/g, ' ').trim();
  if (s.startsWith('the ') && s.length > 4) s = s.slice(4);
  return s;
}
