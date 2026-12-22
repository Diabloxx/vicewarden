// A text editor with line numbers and light syntax colours. The real text lives in a plain textarea.
import { S } from '/store.js';
import { act, button, h } from '/ui.js';

const STRING = `"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'`, NUMBER = '\\b\\d[\\w.]*\\b';
const RULES = {
  toml: new RegExp(`(?<c>#.*)|(?<s>"""[\\s\\S]*?"""|${STRING})|(?<k>^[ \\t]*\\[\\[?[^\\]\\n]*\\]?\\])|(?<n>\\b(?:true|false)\\b|${NUMBER})`, 'gm'),
  lua: new RegExp(`(?<c>--\\[\\[[\\s\\S]*?\\]\\]|--.*)|(?<s>\\[\\[[\\s\\S]*?\\]\\]|${STRING})|(?<k>\\b(?:and|break|do|else|elseif|end|for|function|if|in|local|not|or|repeat|return|then|until|while)\\b)|(?<n>\\b(?:true|false|nil)\\b|${NUMBER})`, 'gm'),
  js: new RegExp(`(?<c>/\\*[\\s\\S]*?\\*/|//.*)|(?<s>\`(?:[^\`\\\\]|\\\\.)*\`|${STRING})|(?<k>\\b(?:async|await|break|case|class|const|else|export|for|function|if|import|let|new|return|switch|throw|try|catch|while)\\b)|(?<n>\\b(?:true|false|null|undefined)\\b|${NUMBER})`, 'gm'),
};
RULES.json = RULES.js;
function paint(text, rule) {
  if (!rule || text.length > 150000) return [text];
  const out = [];
  let at = 0;
  for (const m of text.matchAll(rule)) {
    const kind = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
    out.push(text.slice(at, m.index), h('span', { class: `y-${kind}` }, m[0]));
    at = m.index + m[0].length;
  }
  return [...out, text.slice(at)];
}
export function editor({ title, file, save, back, backLabel = 'Back to files' }) {
  let hash = file.hash, saved = file.content;
  const rule = RULES[title.split('.').pop().toLowerCase()];
  const numbers = h('pre', { class: 'numbers', 'aria-hidden': 'true' }), under = h('pre', { class: 'under', 'aria-hidden': 'true' });
  const draw = () => {
    // The browser drops one trailing newline of a pre; the extra space keeps the last line.
    under.replaceChildren(...paint(area.value, rule), ' ');
    numbers.textContent = Array.from({ length: area.value.split('\n').length }, (_, i) => i + 1).join('\n');
  };
  const area = h('textarea', { spellcheck: 'false', autocapitalize: 'none', wrap: 'off', 'aria-label': title, oninput: draw, onkeydown: (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); submit(); } } });
  area.value = file.content;
  S.dirty = () => area.isConnected && area.value !== saved;
  const go = h('button', { type: 'button', class: 'primary', title: 'Ctrl+S', onclick: () => submit() }, 'Save');
  const submit = () => act(go, async () => { const content = area.value; hash = (await save(content, hash)) || hash; saved = content; });
  draw();
  return h('div', { class: 'stack' }, h('div', { class: 'head' }, h('h2', { class: 'mono' }, title), h('div', { class: 'row' }, back && button(backLabel, () => { if (!S.dirty() || confirm('Discard your unsaved changes?')) back(); }), go)), h('div', { class: 'editor' }, numbers, h('div', { class: 'stage' }, under, area)));
}
window.addEventListener('beforeunload', (e) => { if (S.dirty()) e.preventDefault(); });
