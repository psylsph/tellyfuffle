// Answer normalising shared by every game. Pure: no I/O.

/**
 * Fold text for comparison: Unicode NFKD with accents stripped, lower case, "&" as "and",
 * punctuation removed (letters, digits, emoji and spaces kept), whitespace collapsed.
 */
export function foldText(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split folded text into words. */
export function words(text) {
  const f = foldText(text);
  return f ? f.split(' ') : [];
}

/** Drop a leading word from the set (such as "the"), as long as something is left. */
export function dropLeading(list, leading) {
  return list.length > 1 && leading.has(list[0]) ? list.slice(1) : list;
}

/** True if a and b differ by one insert, delete, substitute or adjacent swap. */
export function withinOneEdit(a, b) {
  const x = [...a];
  const y = [...b];
  if (Math.abs(x.length - y.length) > 1) return false;
  if (x.length === y.length) {
    const diffs = [];
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diffs.push(i);
    if (diffs.length <= 1) return true;
    return (
      diffs.length === 2 &&
      diffs[1] === diffs[0] + 1 &&
      x[diffs[0]] === y[diffs[1]] &&
      x[diffs[1]] === y[diffs[0]]
    );
  }
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  for (let j = i; j < short.length; j++) if (short[j] !== long[j + 1]) return false;
  return true;
}

export const isBlank = (text) => String(text ?? '').trim() === '';
