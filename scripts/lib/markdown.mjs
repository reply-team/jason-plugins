// Markdown to HTML for a plugin's README. The output is safe by construction: every piece of source text is
// escaped, raw HTML in the source is shown as text, and a link is kept only when it is http(s) or mailto.
// Covers what READMEs use: headings, paragraphs, fenced code, lists, blockquotes, tables, rules, inline code,
// emphasis, links and images (an image becomes a link to it).

const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function safeUrl(url, base) {
  const u = url.trim();
  if (/^(https?:|mailto:)/i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return null; // javascript:, data: and the rest
  if (u.startsWith("#")) return null;
  if (!base) return null;
  try { return new URL(u, base).href; } catch { return null; }
}

// `held` is shared with the link text's own pass, so a code span held before the link was matched is found there, and
// the link text, rendered once, is held whole and never escaped again.
function inline(text, base, held = []) {
  const hold = (html) => { held.push(html); return `\u0000${held.length - 1}\u0000`; };
  let s = text.replace(/(`+)([^`]|[^`].*?[^`])\1(?!`)/g, (_, __, code) => hold(`<code>${escapeHtml(code.trim())}</code>`));
  // An attempt starts only at a "[" no backslash escapes. A label holds no "[" but one level of [nested] text, and a
  // URL holds no "[": each attempt stops at the second unescaped "[" after its start, so the time taken grows with the
  // text, not with its square.
  s = s.replace(/(?<!\\)!?\[((?:[^[\]\\]|\\.|\[(?:[^[\]\\]|\\.)*\])*)\]\(([^)\s[]+)(?:\s+"[^"]*")?\)/g, (all, label, url) => {
    const href = safeUrl(url, base);
    const inner = hold(inline(label, base, held));
    return href ? hold(`<a href="${escapeHtml(href)}" rel="noopener noreferrer nofollow">`) + inner + hold("</a>") : inner;
  });
  s = s.replace(/<(https?:\/\/[^<>\s]+)>/g, (_, url) => hold(`<a href="${escapeHtml(url)}" rel="noopener noreferrer nofollow">${escapeHtml(url)}</a>`));
  s = escapeHtml(s);
  s = s.replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>")
       .replace(/(^|[\s(])_([^_\s][^_]*?)_(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => held[Number(n)]);
}

export function renderMarkdown(source, { baseUrl = null } = {}) {
  const lines = source.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").split("\n");
  const out = [];
  let i = 0;
  const isBlockStart = (l) => /^(#{1,6}\s|```|~~~|>|\s*([-*+]|\d+[.)])\s|\s*([-*_])(\s*\3){2,}\s*$)/.test(l);

  const list = (indent) => {
    const ordered = /^\s*\d+[.)]\s/.test(lines[i]);
    out.push(ordered ? "<ol>" : "<ul>");
    while (i < lines.length) {
      const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent) { list(m[1].length); continue; }
      let text = m[3]; i++;
      while (i < lines.length && lines[i].trim() !== "" && !/^\s*([-*+]|\d+[.)])\s/.test(lines[i]) && !/^(#{1,6}\s|```|~~~)/.test(lines[i])) text += " " + lines[i++].trim();
      out.push(`<li>${inline(text, baseUrl)}`);
      while (i < lines.length && lines[i].trim() === "" && /^\s*([-*+]|\d+[.)])\s/.test(lines[i + 1] ?? "")) i++;
      const next = /^(\s*)([-*+]|\d+[.)])\s/.exec(lines[i] ?? "");
      if (next && next[1].length > indent) list(next[1].length);
      out.push("</li>");
    }
    out.push(ordered ? "</ol>" : "</ul>");
  };

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") { i++; continue; }
    const fence = /^(```|~~~)\s*([A-Za-z0-9_+-]*)/.exec(line);
    if (fence) {
      const body = []; i++;
      while (i < lines.length && !lines[i].startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push(`<pre><code${fence[2] ? ` data-lang="${escapeHtml(fence[2])}"` : ""}>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      // A README's own title becomes h2 on the plugin page, whose h1 is the plugin's name.
      const level = Math.min(heading[1].length + 1, 6);
      out.push(`<h${level}>${inline(heading[2], baseUrl)}</h${level}>`); i++; continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (line.startsWith(">")) {
      const body = [];
      while (i < lines.length && lines[i].startsWith(">")) body.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${renderMarkdown(body.join("\n"), { baseUrl })}</blockquote>`);
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s/.test(line)) { list(/^\s*/.exec(line)[0].length); continue; }
    if (line.includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? "")) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
      const head = cells(line); i += 2;
      out.push("<table><thead><tr>" + head.map((c) => `<th>${inline(c, baseUrl)}</th>`).join("") + "</tr></thead><tbody>");
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        out.push("<tr>" + cells(lines[i++]).map((c) => `<td>${inline(c, baseUrl)}</td>`).join("") + "</tr>");
      }
      out.push("</tbody></table>");
      continue;
    }
    const para = [line.trim()]; i++;
    while (i < lines.length && lines[i].trim() !== "" && !isBlockStart(lines[i])) para.push(lines[i++].trim());
    out.push(`<p>${inline(para.join(" "), baseUrl)}</p>`);
  }
  return out.join("\n");
}
