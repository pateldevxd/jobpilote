// Detects search operators (name:) in a dork and flags the ones the selected
// engine does not document. The query itself is never changed.

export const ENGINE_OPERATORS = {
  google: ['site', 'inurl', 'intitle', 'intext', 'filetype', 'ext', 'allintitle',
    'allinurl', 'allintext', 'before', 'after', 'related', 'source', 'define'],
  bing: ['site', 'filetype', 'intitle', 'inbody', 'inanchor', 'ip', 'language',
    'loc', 'location', 'prefer', 'contains', 'feed', 'hasfeed', 'url', 'instreamset'],
  duckduckgo: ['site', 'filetype', 'intitle', 'inurl', 'region'],
  brave: ['site', 'filetype', 'ext', 'intitle', 'inbody', 'inpage', 'lang', 'loc'],
};

export function findOperators(query) {
  const unquoted = query.replace(/"[^"]*"/g, ' ');
  const re = /(?:^|[\s(|])[-+]?([a-zA-Z_]+):(?!\/\/)/g;
  const found = [];
  let m;
  while ((m = re.exec(unquoted))) {
    const name = m[1].toLowerCase();
    if (!found.includes(name)) found.push(name);
  }
  return found;
}

export function unsupportedOperators(query, engineId) {
  const known = ENGINE_OPERATORS[engineId];
  if (!known) return []; // custom engines: unknown, nothing to flag
  return findOperators(query).filter((op) => !known.includes(op));
}
