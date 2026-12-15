// Parses an imported TXT file of dorks: one query per line.
// The original line is kept byte-for-byte (`raw`); `query` only drops
// surrounding whitespace. Nothing is ever dropped silently: empty lines
// are counted, duplicates are kept and marked.

export const MAX_QUERY_LENGTH = 2048;

export function dupKey(query) {
  return query.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function parseDorkFile(text, existingKeys = new Set()) {
  if (typeof text !== 'string') throw new TypeError('text must be a string');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // UTF-8 BOM
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop(); // final newline

  const items = [];
  const seen = new Map();
  let emptyLines = 0;

  lines.forEach((raw, i) => {
    const query = raw.trim();
    if (!query) { emptyLines++; return; }
    const key = dupKey(query);
    let duplicateOfLine = null;
    let duplicateOfQueue = false;
    if (seen.has(key)) duplicateOfLine = seen.get(key);
    else if (existingKeys.has(key)) duplicateOfQueue = true;
    else seen.set(key, i + 1);
    items.push({
      line: i + 1,
      raw,
      query,
      key,
      duplicateOfLine,
      duplicateOfQueue,
      tooLong: query.length > MAX_QUERY_LENGTH,
    });
  });

  return {
    totalLines: lines.length,
    emptyLines,
    items,
    duplicates: items.filter((x) => x.duplicateOfLine || x.duplicateOfQueue).length,
    tooLong: items.filter((x) => x.tooLong).length,
  };
}
