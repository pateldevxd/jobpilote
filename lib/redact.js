// Removes secrets from any text before it is logged or exported.

export function redact(text, secrets = []) {
  let s = String(text);
  for (const secret of secrets) {
    if (secret && String(secret).length >= 3) s = s.split(String(secret)).join('***');
  }
  s = s.replace(/(\/\/)[^/\s:@]+:[^/\s@]+@/g, '$1***:***@');
  s = s.replace(/\b(token|api[_-]?key|password|passwd|authorization)(["'\s:=]+)([^\s"',&]+)/gi, '$1$2***');
  return s;
}
