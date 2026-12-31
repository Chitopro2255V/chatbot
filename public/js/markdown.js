// Small Markdown renderer. Every piece of text goes through escape() before it
// is placed in the output, so the result is safe to use as innerHTML.

const MAX_DEPTH = 12;

const escape = (text) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const FENCE = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const link = (href, label) =>
  `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;

function inline(source) {
  // Finished pieces are parked and replaced by a marker so later rules skip them.
  const parked = [];
  const park = (html) => `\u0000${parked.push(html) - 1}\u0000`;

  let text = source
    .replaceAll('\u0000', '')
    .replace(/(`+)([^`]+)\1(?!`)/g, (_, _ticks, code) => park(`<code>${escape(code.trim() || code)}</code>`))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, (_, char) => park(escape(char)))
    .replace(/\[([^[\]]+)\]\(((?:https?:\/\/|mailto:)(?:[^\s()<>"]|\([^\s()<>"]*\))+)\)/g, (_, label, href) =>
      park(link(href, styles(escape(label)))),
    )
    .replace(/https?:\/\/[^\s<>"\u0000]+/g, (match) => {
      const href = match.replace(/[.,;:!?'*_~\])]+$/, '');
      return park(link(href, escape(href))) + match.slice(href.length);
    });

  text = styles(escape(text));
  // A link label may contain a parked piece of its own, hence the second pass.
  for (let pass = 0; pass < 2; pass++) text = text.replace(/\u0000(\d+)\u0000/g, (_, i) => parked[i] ?? '');
  return text.replaceAll('\n', '<br>');
}

function styles(text) {
  return text
    .replace(/\*\*\*(?=\S)([^*]+?)(?<=\S)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*(?=\S)((?:[^*]|\*(?!\*))+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<![\p{L}\p{N}_])__(?=\S)([^_]+?)(?<=\S)__(?![\p{L}\p{N}_])/gu, '<strong>$1</strong>')
    .replace(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, '<em>$1</em>')
    .replace(/(?<![\p{L}\p{N}_])_(?=\S)([^_\n]+?)(?<=\S)_(?![\p{L}\p{N}_])/gu, '<em>$1</em>')
    .replace(/~~(?=\S)([^~]+?)(?<=\S)~~/g, '<del>$1</del>');
}

const codeBlock = (language, code) =>
  `<figure class="code"><figcaption>${escape(language || 'código')}<button type="button" data-copy>Copiar</button></figcaption>` +
  `<pre tabindex="0"><code>${escape(code)}</code></pre></figure>`;

const cells = (line) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'));

function table(lines) {
  const align = cells(lines[1]).map((rule) =>
    /^:-+:$/.test(rule) ? 'center' : /-:$/.test(rule) ? 'right' : '',
  );
  const row = (line, tag) => {
    const values = cells(line);
    return `<tr>${align
      .map((side, i) => `<${tag}${side && ` class="${side}"`}>${inline(values[i] ?? '')}</${tag}>`)
      .join('')}</tr>`;
  };
  const body = lines.slice(2).map((line) => row(line, 'td')).join('');
  return `<div class="table" tabindex="0"><table><thead>${row(lines[0], 'th')}</thead><tbody>${body}</tbody></table></div>`;
}

const indentOf = (line) => line.length - line.trimStart().length;

function list(lines, start, depth) {
  const first = ITEM.exec(lines[start]);
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items = [];
  let i = start;

  while (i < lines.length) {
    const match = ITEM.exec(lines[i]);
    if (!match || match[1].length > base + 1 || match[1].length < base || /\d/.test(match[2]) !== ordered) break;
    const content = [match[3]];
    const width = lines[i].length - match[3].length;
    i += 1;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        const next = lines.slice(i + 1).find((l) => l.trim());
        if (next === undefined || indentOf(next) <= base) break;
        content.push('');
      } else if (indentOf(line) > base + 1) {
        content.push(line.slice(Math.min(width, indentOf(line))));
      } else if (ITEM.test(line) || !lines[i - 1].trim() || startsBlock(line)) {
        break;
      } else {
        content.push(line);
      }
      i += 1;
    }
    items.push(`<li>${unwrap(blocks(content, depth + 1))}</li>`);
    // A blank line between two items does not split the list.
    let next = i;
    while (next < lines.length && !lines[next].trim()) next += 1;
    if (next > i && next < lines.length) {
      const sibling = ITEM.exec(lines[next]);
      if (sibling && sibling[1].length === base && /\d/.test(sibling[2]) === ordered && !RULE.test(lines[next])) i = next;
    }
  }

  const number = Number.parseInt(first[2], 10);
  const open = ordered ? `<ol${number === 1 ? '' : ` start="${number}"`}>` : '<ul>';
  return { html: `${open}${items.join('')}${ordered ? '</ol>' : '</ul>'}`, next: i };
}

/** A lone leading paragraph inside a list item does not need its <p>. */
const unwrap = (html) => (html.split('<p>').length === 2 ? html.replace(/^<p>(.*?)<\/p>/s, '$1') : html);

const startsBlock = (line) =>
  FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ITEM.test(line);

function blocks(lines, depth = 0) {
  if (depth > MAX_DEPTH) return `<p>${inline(lines.join('\n').trim())}</p>`;
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      const [, indent, marks, language] = fence;
      const code = [];
      i += 1;
      while (i < lines.length && !(lines[i].trim().startsWith(marks) && !lines[i].trim().replaceAll(marks[0], ''))) {
        code.push(lines[i].slice(Math.min(indent.length, indentOf(lines[i]))));
        i += 1;
      }
      i += 1;
      out.push(codeBlock(language, code.join('\n')));
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length + 2, 6);
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }

    if (RULE.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      const quoted = [];
      while (i < lines.length && QUOTE.test(lines[i])) quoted.push(lines[i++].replace(QUOTE, ''));
      out.push(`<blockquote>${blocks(quoted, depth + 1)}</blockquote>`);
      continue;
    }

    if (ITEM.test(line)) {
      const { html, next } = list(lines, i, depth);
      out.push(html);
      i = next;
      continue;
    }

    if (line.includes('|') && lines[i + 1]?.includes('-') && TABLE_RULE.test(lines[i + 1])) {
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(lines[i++]);
      if (rows.length > 1) {
        out.push(table(rows));
        continue;
      }
      i -= rows.length;
    }

    const paragraph = [line.trim()];
    i += 1;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) paragraph.push(lines[i++].trim());
    out.push(`<p>${inline(paragraph.join('\n'))}</p>`);
  }
  return out.join('');
}

export function toHtml(markdown) {
  return blocks(markdown.replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n'));
}
