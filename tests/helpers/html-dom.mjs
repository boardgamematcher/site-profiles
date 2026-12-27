/**
 * Minimal zero-dependency HTML-to-DOM parser & CSS selector matcher for testing
 * ProfileEngine against real HTML fixtures in Node CI without external packages.
 */

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function decodeEntities(str) {
  return String(str)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function parseAttributes(attrStr) {
  const attrs = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

function splitTopLevel(str, sep) {
  const out = [];
  let depthParen = 0;
  let depthBracket = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === quote && str[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depthParen++;
    else if (ch === ')' && depthParen > 0) depthParen--;
    else if (ch === '[') depthBracket++;
    else if (ch === ']' && depthBracket > 0) depthBracket--;
    else if (ch === sep && depthParen === 0 && depthBracket === 0) {
      out.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function tokenizeComplexSelector(sel) {
  const tokens = [];
  let i = 0;
  const s = sel.trim();
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (i < s.length && s[i] !== '>' && s[i] !== '+') {
        if (tokens.length && tokens[tokens.length - 1] !== '>' && tokens[tokens.length - 1] !== '+') {
          tokens.push(' ');
        }
      }
      continue;
    }
    if (s[i] === '>' || s[i] === '+') {
      if (tokens.length && tokens[tokens.length - 1] === ' ') tokens.pop();
      tokens.push(s[i]);
      i++;
      while (i < s.length && /\s/.test(s[i])) i++;
      continue;
    }
    let buf = '';
    let dp = 0;
    let db = 0;
    let q = null;
    while (i < s.length) {
      const ch = s[i];
      if (q) {
        buf += ch;
        if (ch === q && s[i - 1] !== '\\') q = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") q = ch;
      else if (ch === '(') dp++;
      else if (ch === ')' && dp > 0) dp--;
      else if (ch === '[') db++;
      else if (ch === ']' && db > 0) db--;
      else if (dp === 0 && db === 0 && (/\s/.test(ch) || ch === '>' || ch === '+')) break;
      buf += ch;
      i++;
    }
    if (buf) tokens.push(buf);
  }
  return tokens;
}

function matchesCompound(el, compound) {
  if (!el || el.nodeType !== 1) return false;
  let rest = compound.trim();
  while (rest.length > 0) {
    if (rest.startsWith(':is(') || rest.startsWith(':has(')) {
      const isHas = rest.startsWith(':has(');
      let depth = 0;
      let q = null;
      let end = -1;
      for (let i = 4; i < rest.length; i++) {
        const ch = rest[i];
        if (q) {
          if (ch === q && rest[i - 1] !== '\\') q = null;
          continue;
        }
        if (ch === '"' || ch === "'") q = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end < 0) return false;
      const inner = rest.slice(5, end);
      rest = rest.slice(end + 1);
      if (isHas) {
        if (el.querySelectorAll(inner).length === 0) return false;
      } else if (!el.matches(inner)) {
        return false;
      }
      continue;
    }

    if (rest.startsWith('[')) {
      const close = rest.indexOf(']');
      if (close < 0) return false;
      const expr = rest.slice(1, close).trim();
      rest = rest.slice(close + 1);
      const m = expr.match(/^([^\s=*^$~!]+)\s*(?:([*^$]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?$/);
      if (!m) return false;
      const attrName = m[1].toLowerCase();
      const op = m[2];
      const expected = m[3] ?? m[4] ?? m[5] ?? '';
      if (!Object.prototype.hasOwnProperty.call(el.attrs, attrName)) return false;
      const actual = el.attrs[attrName];
      if (op === '=' && actual !== expected) return false;
      if (op === '*=' && !actual.includes(expected)) return false;
      if (op === '^=' && !actual.startsWith(expected)) return false;
      if (op === '$=' && !actual.endsWith(expected)) return false;
      continue;
    }

    if (rest.startsWith('#')) {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m) return false;
      rest = rest.slice(m[0].length);
      if (el.attrs.id !== m[1]) return false;
      continue;
    }

    if (rest.startsWith('.')) {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m) return false;
      rest = rest.slice(m[0].length);
      if (!el.classSet.has(m[1])) return false;
      continue;
    }

    const tagMatch = rest.match(/^([a-zA-Z0-9_-]+|\*)/);
    if (!tagMatch) return false;
    rest = rest.slice(tagMatch[0].length);
    if (tagMatch[1] !== '*' && el.tagName !== tagMatch[1].toUpperCase()) return false;
  }
  return true;
}

function matchesComplex(el, tokens) {
  let idx = tokens.length - 1;
  if (idx < 0 || !matchesCompound(el, tokens[idx])) return false;
  let cur = el;
  idx--;
  while (idx >= 0) {
    const comb = tokens[idx];
    const targetCompound = tokens[idx - 1];
    if (comb === '>') {
      cur = cur.parentElement;
      if (!cur || !matchesCompound(cur, targetCompound)) return false;
      idx -= 2;
    } else if (comb === '+') {
      cur = cur.previousElementSibling;
      if (!cur || !matchesCompound(cur, targetCompound)) return false;
      idx -= 2;
    } else if (comb === ' ') {
      let anc = cur.parentElement;
      let matched = null;
      while (anc) {
        if (matchesCompound(anc, targetCompound)) {
          matched = anc;
          break;
        }
        anc = anc.parentElement;
      }
      if (!matched) return false;
      cur = matched;
      idx -= 2;
    } else {
      return false;
    }
  }
  return true;
}

class HtmlElement {
  constructor(tagName, attrs = {}, parent = null) {
    this.nodeType = 1;
    this.tagName = tagName.toUpperCase();
    this.attrs = attrs;
    this.classSet = new Set(String(attrs.class || '').split(/\s+/).filter(Boolean));
    this.parentElement = parent;
    this.children = [];
    this.textParts = [];
    if (attrs.src !== undefined) this.src = attrs.src;
    if (attrs.href !== undefined) this.href = attrs.href;
  }

  get textContent() {
    let out = '';
    for (const part of this.textParts) {
      out += typeof part === 'string' ? part : part.textContent;
    }
    return out;
  }

  get previousElementSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx > 0 ? this.parentElement.children[idx - 1] : null;
  }

  get nextElementSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx >= 0 && idx + 1 < this.parentElement.children.length
      ? this.parentElement.children[idx + 1]
      : null;
  }

  getAttribute(name) {
    const key = String(name).toLowerCase();
    return Object.prototype.hasOwnProperty.call(this.attrs, key) ? this.attrs[key] : null;
  }

  matches(selectorList) {
    const parts = splitTopLevel(selectorList, ',');
    return parts.some((sel) => matchesComplex(this, tokenizeComplexSelector(sel)));
  }

  closest(selectorList) {
    let cur = this;
    while (cur) {
      if (cur.matches(selectorList)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selectorList) {
    const parts = splitTopLevel(selectorList, ',').map(tokenizeComplexSelector);
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (parts.some((tokens) => matchesComplex(child, tokens))) {
          out.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return out;
  }

  querySelector(selectorList) {
    return this.querySelectorAll(selectorList)[0] || null;
  }
}

export function parseHtmlDocument(html, url = 'https://example.com/') {
  const root = new HtmlElement('DOCUMENT', {}, null);
  root.nodeType = 9;
  const stack = [root];
  const str = String(html || '');
  let pos = 0;

  while (pos < str.length) {
    const lt = str.indexOf('<', pos);
    if (lt < 0) {
      stack[stack.length - 1].textParts.push(decodeEntities(str.slice(pos)));
      break;
    }
    if (lt > pos) {
      stack[stack.length - 1].textParts.push(decodeEntities(str.slice(pos, lt)));
    }
    if (str.startsWith('<!--', lt)) {
      const end = str.indexOf('-->', lt + 4);
      pos = end < 0 ? str.length : end + 3;
      continue;
    }
    if (str.startsWith('<!', lt) || str.startsWith('<?', lt)) {
      const end = str.indexOf('>', lt + 2);
      pos = end < 0 ? str.length : end + 1;
      continue;
    }
    const gt = str.indexOf('>', lt + 1);
    if (gt < 0) break;
    const rawTag = str.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (rawTag.startsWith('/')) {
      const closeName = rawTag.slice(1).trim().toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === closeName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const cleanTag = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = cleanTag.search(/\s/);
    const tagName = (spaceIdx < 0 ? cleanTag : cleanTag.slice(0, spaceIdx)).toLowerCase();
    const attrStr = spaceIdx < 0 ? '' : cleanTag.slice(spaceIdx + 1);
    const parent = stack[stack.length - 1];
    const el = new HtmlElement(tagName, parseAttributes(attrStr), parent);
    parent.children.push(el);
    parent.textParts.push(el);

    if (tagName === 'script' || tagName === 'style') {
      if (!selfClosing) {
        const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
        const m = closeRe.exec(str.slice(pos));
        if (m) {
          el.textParts.push(str.slice(pos, pos + m.index));
          pos += m.index + m[0].length;
        } else {
          el.textParts.push(str.slice(pos));
          pos = str.length;
        }
      }
      continue;
    }

    if (!selfClosing && !VOID_TAGS.has(tagName)) {
      stack.push(el);
    }
  }

  return {
    location: { href: url },
    baseURI: url,
    getElementById(id) {
      return root.querySelector(`#${id}`);
    },
    querySelector(sel) {
      return root.querySelector(sel);
    },
    querySelectorAll(sel) {
      return root.querySelectorAll(sel);
    },
  };
}
