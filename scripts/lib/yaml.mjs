// A reader for the part of YAML 1.2 (core schema) that plugin.yaml files use: block mappings and sequences,
// flow sequences and mappings, folded and literal block scalars, quoted and plain scalars, comments.
// No anchors, aliases, tags or multiple documents: a manifest that needs them is refused.

export class YamlError extends Error {}

const OPENERS = " \t[{,:";

// The text of a line without its comment. A quote opens only at the start of a token, so "Jason's" stays text.
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = null;
    } else if ((c === '"' || c === "'") && (i === 0 || OPENERS.includes(line[i - 1]))) {
      quote = c;
    } else if (c === "#" && (i === 0 || line[i - 1] === " " || line[i - 1] === "\t")) {
      return line.slice(0, i);
    }
  }
  return line;
}

function scalar(text) {
  const t = text.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^[-+]?(0|[1-9][0-9]*)$/.test(t)) return Number(t);
  if (/^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/.test(t)) return Number(t);
  return t;
}

function unquote(t) {
  if (t[0] === '"') {
    try { return JSON.parse(t); } catch { throw new YamlError(`bad double-quoted text: ${t}`); }
  }
  return t.slice(1, -1).replace(/''/g, "'");
}

// Flow syntax: [a, b], { k: v }, nested, on one logical line.
function parseFlow(src) {
  let i = 0;
  const ws = () => { while (i < src.length && /\s/.test(src[i])) i++; };
  const quoted = () => {
    const q = src[i]; let j = i + 1;
    while (j < src.length && src[j] !== q) { if (src[j] === "\\" && q === '"') j++; j++; }
    if (j >= src.length) throw new YamlError("unterminated quote in flow value");
    const text = src.slice(i, j + 1); i = j + 1;
    return unquote(text);
  };
  const plain = (stops) => {
    const start = i;
    while (i < src.length && !stops.includes(src[i])) {
      if (src[i] === ":" && stops.includes(":") === false && (src[i + 1] === " " || src[i + 1] === undefined)) break;
      i++;
    }
    return src.slice(start, i).trim();
  };
  const value = () => {
    ws();
    if (src[i] === "[") {
      i++; const out = [];
      for (;;) {
        ws();
        if (src[i] === "]") { i++; return out; }
        out.push(value()); ws();
        if (src[i] === ",") i++;
        else if (src[i] !== "]") throw new YamlError("expected , or ] in flow sequence");
      }
    }
    if (src[i] === "{") {
      i++; const out = {};
      for (;;) {
        ws();
        if (src[i] === "}") { i++; return out; }
        const key = src[i] === '"' || src[i] === "'" ? quoted() : plainKey();
        ws();
        if (src[i] !== ":") throw new YamlError(`expected : after key ${key} in flow mapping`);
        i++;
        out[key] = value(); ws();
        if (src[i] === ",") i++;
        else if (src[i] !== "}") throw new YamlError("expected , or } in flow mapping");
      }
    }
    if (src[i] === '"' || src[i] === "'") return quoted();
    return scalar(plain(",]}"));
  };
  const plainKey = () => {
    const start = i;
    while (i < src.length && src[i] !== ":" && src[i] !== "," && src[i] !== "}") i++;
    return src.slice(start, i).trim();
  };
  const v = value(); ws();
  if (i < src.length) throw new YamlError(`unexpected text after flow value: ${src.slice(i)}`);
  return v;
}

function depth(text) {
  let d = 0, quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === "\\" && quote === '"') i++; else if (c === quote) quote = null; }
    else if ((c === '"' || c === "'") && (i === 0 || OPENERS.includes(text[i - 1]))) quote = c;
    else if (c === "[" || c === "{") d++;
    else if (c === "]" || c === "}") d--;
  }
  return d;
}

// Splits "key: rest" at the first ": " (or a trailing ":") that is outside quotes.
function splitKey(content) {
  let quote = null;
  for (let i = 0; i < content.length; i++) {
    const c = content[i];
    if (quote) { if (c === "\\" && quote === '"') i++; else if (c === quote) quote = null; }
    else if ((c === '"' || c === "'") && i === 0) quote = c;
    else if (c === ":" && (i === content.length - 1 || content[i + 1] === " ")) {
      let key = content.slice(0, i).trim();
      if (key[0] === '"' || key[0] === "'") key = unquote(key);
      return [key, content.slice(i + 1).trim()];
    }
  }
  return null;
}

export function parseYaml(text) {
  if (/^\s*(---|\.\.\.)\s*$/m.test(text.replace(/^---\s*\n/, ""))) throw new YamlError("more than one document");
  const raw = text.replace(/^﻿/, "").replace(/^---\s*\n/, "").split(/\r?\n/);
  if (raw.some((l) => /^\s*\t/.test(l))) throw new YamlError("tabs are not allowed for indentation");
  let pos = 0;

  const indentOf = (line) => line.length - line.trimStart().length;
  // The next line that carries content, or null. Does not consume it.
  const peek = () => {
    while (pos < raw.length) {
      const content = stripComment(raw[pos]).trimEnd();
      if (content.trim() !== "") return { indent: indentOf(content), content: content.trim() };
      pos++;
    }
    return null;
  };

  const blockScalar = (header, parentIndent) => {
    const folded = header[0] === ">";
    const strip = header.includes("-");
    const lines = [];
    let blockIndent = null;
    while (pos < raw.length) {
      const line = raw[pos];
      if (line.trim() === "") { lines.push(""); pos++; continue; }
      const ind = indentOf(line);
      if (ind <= parentIndent) break;
      if (blockIndent === null) blockIndent = ind;
      lines.push(line.slice(Math.min(blockIndent, ind)));
      pos++;
    }
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    let out;
    if (folded) {
      out = "";
      for (let k = 0; k < lines.length; k++) {
        if (k === 0) out = lines[0];
        else if (lines[k] === "") out += "\n";
        else out += (out.endsWith("\n") ? "" : " ") + lines[k];
      }
    } else out = lines.join("\n");
    return strip ? out : out + "\n";
  };

  const inlineValue = (rest, indent) => {
    if (rest[0] === ">" || rest[0] === "|") {
      if (!/^[>|][-+]?$/.test(rest)) throw new YamlError(`unsupported block scalar header: ${rest}`);
      return blockScalar(rest, indent);
    }
    if (rest[0] === "&" || rest[0] === "*" || rest[0] === "!") throw new YamlError("anchors, aliases and tags are not supported");
    if (rest[0] === "[" || rest[0] === "{") {
      let src = rest;
      while (depth(src) > 0) {
        if (pos >= raw.length) throw new YamlError("unterminated flow value");
        src += " " + stripComment(raw[pos++]).trim();
      }
      return parseFlow(src);
    }
    if (rest[0] === '"' || rest[0] === "'") return unquote(rest);
    // A plain scalar may continue on more-indented lines.
    let value = rest;
    for (let next = peek(); next && next.indent > indent && !splitKey(next.content) && !next.content.startsWith("- "); next = peek()) {
      value += " " + next.content; pos++;
    }
    return scalar(value);
  };

  const node = (minIndent) => {
    const line = peek();
    if (!line || line.indent < minIndent) return null;
    return line.content === "-" || line.content.startsWith("- ") ? sequence(line.indent) : mapping(line.indent);
  };

  const mapping = (indent) => {
    const out = {};
    for (let line = peek(); line && line.indent === indent; line = peek()) {
      if (line.content === "-" || line.content.startsWith("- ")) break;
      const kv = splitKey(line.content);
      if (!kv) throw new YamlError(`line ${pos + 1}: expected "key: value", got: ${line.content}`);
      const [key, rest] = kv;
      if (Object.hasOwn(out, key)) throw new YamlError(`line ${pos + 1}: duplicate key ${key}`);
      pos++;
      if (rest !== "") { out[key] = inlineValue(rest, indent); continue; }
      const next = peek();
      if (next && next.indent > indent) out[key] = node(indent + 1);
      else if (next && next.indent === indent && (next.content === "-" || next.content.startsWith("- "))) out[key] = sequence(indent);
      else out[key] = null;
    }
    const after = peek();
    if (after && after.indent > indent) throw new YamlError(`line ${pos + 1}: unexpected indentation`);
    return out;
  };

  const sequence = (indent) => {
    const out = [];
    for (let line = peek(); line && line.indent === indent && (line.content === "-" || line.content.startsWith("- ")); line = peek()) {
      const rest = line.content === "-" ? "" : line.content.slice(2).trim();
      if (rest === "") { pos++; out.push(node(indent + 1)); continue; }
      const flowOrQuoted = "[{\"'>|".includes(rest[0]);
      if (!flowOrQuoted && splitKey(rest)) {
        // "- key: value": a mapping that starts on the dash line. Re-read the line as that mapping's first line.
        const inner = indent + (line.content.length - rest.length);
        raw[pos] = " ".repeat(inner) + rest;
        out.push(mapping(inner));
        continue;
      }
      pos++;
      out.push(inlineValue(rest, indent));
    }
    return out;
  };

  const first = peek();
  if (!first) return null;
  const value = node(0);
  if (peek()) throw new YamlError(`line ${pos + 1}: unexpected content`);
  return value;
}
