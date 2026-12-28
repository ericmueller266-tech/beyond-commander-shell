function prodContains(text, term) {
  const hay = String(text).toLowerCase(), needle = term.toLowerCase();
  if (!needle) return false;
  const latin = /[\p{Script=Latin}\p{N}_]/u;
  const left = latin.test(needle[0]), right = latin.test(needle.at(-1));
  // A neighboring code point occupies at most two UTF-16 units. Expanding
  // both halves of a repetitive draft for every candidate blocks typing.
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    if (left && /[\p{L}\p{N}_]$/u.test(hay.slice(Math.max(0, i - 2), i))) continue;
    const end = i + needle.length;
    if (right && /^[\p{L}\p{N}_]/u.test(hay.slice(end, end + 2))) continue;
    return true;
  }
  return false;
}
