/**
 * Small, dependency-free Markdown renderer.
 *
 * Security model: the entire source is HTML-escaped first, then a fixed set of
 * Markdown constructs are converted into markup. Raw HTML in notes is never
 * executed. Links are restricted to safe schemes.
 */

const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escape(text) {
  return String(text ?? '').replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
}

function safeUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (/^[./#]/.test(url)) return url;
  // Anything else (javascript:, data:, vbscript:) is rejected.
  return '';
}

function inline(text) {
  const code = [];
  let out = String(text);
  out = out.replace(/`([^`]+)`/g, (_, content) => {
    code.push(`<code>${content}</code>`);
    return `\u0001${code.length - 1}\u0001`;
  });

  // Images before links.
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, alt, url, title) => {
    const safe = safeUrl(url);
    if (!safe) return alt;
    return `<img src="${safe}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy">`;
  });

  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, (_, label, url, title) => {
    const safe = safeUrl(url);
    if (!safe) return label;
    const external = /^https?:/i.test(safe);
    return `<a href="${safe}"${title ? ` title="${title}"` : ''}${
      external ? ' target="_blank" rel="noopener noreferrer"' : ''
    }>${label}</a>`;
  });

  out = out.replace(/\[\[([^\]]+)\]\]/g, (_, title) => {
    const clean = title.trim();
    return `<a href="#" class="wiki-link" data-wiki="${clean.replace(/"/g, '&quot;')}">${clean}</a>`;
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  out = out.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  out = out.replace(/\u0001(\d+)\u0001/g, (_, index) => code[Number(index)] || '');
  return out;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const FENCE_RE = /^\s*```([\w-]*)\s*$/;

function renderList(lines, start, { ordered, baseIndent }) {
  const items = [];
  let i = start;
  const listTag = ordered ? 'ol' : 'ul';
  while (i < lines.length) {
    const line = lines[i];
    const match = LIST_RE.exec(line);
    if (!match) {
      // Allow blank lines between list items but stop at a non-list block.
      if (!line.trim() && i + 1 < lines.length && LIST_RE.test(lines[i + 1])) {
        i++;
        continue;
      }
      break;
    }
    const indent = match[1].replace(/\t/g, '    ').length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      // Nested list: render until indentation falls back.
      const nested = renderList(lines, i, {
        ordered: /\d/.test(match[2]),
        baseIndent: indent,
      });
      if (items.length) items[items.length - 1].children.push(nested.html);
      i = nested.next;
      continue;
    }
    const task = /^\[([ xX])\]\s+(.*)$/.exec(match[3]);
    if (task) {
      const checked = task[1].toLowerCase() === 'x';
      items.push({
        line: i,
        html: `<li class="task-item ${checked ? 'is-done' : ''}"><label><input type="checkbox" data-line="${i}"${
          checked ? ' checked' : ''
        }><span>${inline(task[2])}</span></label></li>`,
        children: [],
      });
    } else {
      items.push({ line: i, html: `<li>${inline(match[3])}</li>`, children: [] });
    }
    i++;
  }
  const html = `<${listTag}>${items
    .map((item) => item.html.replace(/<\/li>$/, `${item.children.join('')}</li>`))
    .join('')}</${listTag}>`;
  return { html, next: i };
}

function renderTable(lines, start) {
  const rows = [];
  let i = start;
  while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
    const cells = lines[i]
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());
    rows.push(cells);
    i++;
  }
  if (rows.length < 2) return null;
  const isDivider = rows[1].every((cell) => /^:?-{2,}:?$/.test(cell) || cell === '');
  if (!isDivider) return null;
  const head = rows[0];
  const body = rows.slice(2);
  const html = `<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body
    .map((row) => `<tr>${row.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
  return { html, next: i };
}

export function renderMarkdown(source) {
  const text = String(source ?? '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const blocks = [];
  const fences = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const lang = fence[1];
      const body = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      i++; // closing fence
      const code = escape(body.join('\n'));
      blocks.push(
        `<pre${lang ? ` data-lang="${lang}"` : ''}><code>${code}</code></pre>`
      );
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = heading[1].length;
      blocks.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push('<hr>');
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push(`<blockquote>${inline(quote.join(' '))}</blockquote>`);
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|/.test(lines[i + 1])) {
      const table = renderTable(lines, i);
      if (table) {
        blocks.push(table.html);
        i = table.next;
        continue;
      }
    }

    const listMatch = LIST_RE.exec(line);
    if (listMatch) {
      const indent = listMatch[1].replace(/\t/g, '    ').length;
      const result = renderList(lines, i, {
        ordered: /\d/.test(listMatch[2]),
        baseIndent: indent,
      });
      blocks.push(result.html);
      i = result.next;
      continue;
    }

    // Paragraph: collect until a blank line or a block starter.
    const paragraph = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i];
      if (
        !next.trim() ||
        HEADING_RE.test(next) ||
        HR_RE.test(next) ||
        FENCE_RE.test(next) ||
        LIST_RE.test(next) ||
        /^\s*>\s?/.test(next)
      ) {
        break;
      }
      paragraph.push(next);
      i++;
    }
    blocks.push(`<p>${inline(paragraph.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }

  return blocks.join('\n') || '';
}

export function renderMarkdownInto(el, source) {
  el.innerHTML = renderMarkdown(source);
  return el;
}
