// Small line-based edits of server.toml that keep its comments, the same way SixM's own scripts do it.
// Windows writes these files with CRLF. Work on LF and put the line endings back.
export const keepLines = (source, edit) => (source.includes('\r\n') ? edit(source.replaceAll('\r\n', '\n')).replaceAll('\n', '\r\n') : edit(source));

const header = /^\s*\[\[?\s*([^\]]+?)\s*\]\]?/;
const keyLine = (key) => new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*(.*)$`);

export function tomlGet(source, section, key) {
  let current = '';
  const re = keyLine(key);
  for (const line of source.split(/\r?\n/)) {
    const h = line.match(header);
    if (h) { current = h[1]; continue; }
    if (current !== section) continue;
    const m = line.match(re);
    if (!m) continue;
    const raw = m[1].trim();
    if (raw[0] === '"') { const s = raw.match(/^"(?:[^"\\]|\\.)*"/); try { return JSON.parse(s[0]); } catch { return raw; } }
    const bare = raw.replace(/\s*#.*$/, '');
    if (bare === 'true' || bare === 'false') return bare === 'true';
    return /^-?\d+$/.test(bare) ? Number(bare) : bare;
  }
  return undefined;
}

/** Sets a key in [section], adding the key or the section when missing. */
export const tomlSet = (source, section, key, value) => keepLines(source, (s) => set(s, section, key, value));
function set(source, section, key, value) {
  const literal = typeof value === 'string' ? JSON.stringify(value) : Array.isArray(value) ? JSON.stringify(value) : String(value);
  const lines = source.split('\n');
  const re = keyLine(key);
  let current = '', at = -1;
  for (let i = 0; i < lines.length; i++) {
    const h = lines[i].match(header);
    if (h) { current = h[1]; if (current === section && at < 0) at = i; continue; }
    if (current === section && re.test(lines[i])) { lines[i] = `${key} = ${literal}`; return lines.join('\n'); }
  }
  if (at >= 0) { lines.splice(at + 1, 0, `${key} = ${literal}`); return lines.join('\n'); }
  return `${source.replace(/\n*$/, '\n')}\n[${section}]\n${key} = ${literal}\n`;
}
