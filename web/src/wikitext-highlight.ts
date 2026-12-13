/**
 * Colour for the generated wikitext panes.
 *
 * The Rust generator owns the markup text.
 * This module only wraps spans around token runs in that text.
 * Span text concatenates back to the source, so Copy stays exact.
 * Colours come from theme variables in the stylesheet.
 */

/** Escape text for HTML content. */
function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** HTML for one escaped run under a highlight class. */
function span(cls: string, text: string): string {
  return `<span class="${cls}">${escapeHtml(text)}</span>`;
}

/** Escape a plain run with zero highlight classes. */
function plain(text: string): string {
  return escapeHtml(text);
}

/** Section family for a heading phrase, as a class suffix. */
function sectionKind(phrase: string): string {
  const words = phrase.toLowerCase();
  if (words.includes("hazard")) return "hazards";
  if (words.includes("identifier")) return "identifiers";
  if (words.includes("legal")) return "legal";
  if (words.includes("licen")) return "license";
  if (
    words.includes("pharmacolog") ||
    words.includes("pharmacokinetic") ||
    words.includes("clinical")
  ) {
    return "pharmacology";
  }
  if (
    words.includes("propert") ||
    words.includes("chemical") ||
    words.includes("physical")
  ) {
    return "properties";
  }
  return "";
}

/** Wrap a whole line in its section class. */
function sectionLine(kind: string, html: string): string {
  const suffix = kind === "" ? "" : ` wx-section--${kind}`;
  return `<span class="wx-section${suffix}">${html}</span>`;
}

/** Highlight the inside of one template call, braces handled apart. */
function templateInner(inner: string): string {
  const parts = inner.split("|");
  const name = parts[0] ?? "";
  let html = span("wx-template", name);
  for (const part of parts.slice(1)) {
    html += span("wx-punct", "|");
    const eq = part.indexOf("=");
    if (eq === -1) {
      html += highlightInline(part);
    } else {
      html += span("wx-param", part.slice(0, eq));
      html += span("wx-punct", "=");
      html += highlightInline(part.slice(eq + 1));
    }
  }
  return html;
}

/** Highlight comments, template calls and links inside a value run. */
export function highlightInline(text: string): string {
  let html = "";
  let rest = text;
  while (rest.length > 0) {
    const atComment = rest.indexOf("<!--");
    const atTemplate = rest.indexOf("{{");
    const atLink = rest.indexOf("[[");
    const starts = [atComment, atTemplate, atLink].filter((at) => at >= 0);
    if (starts.length === 0) {
      html += plain(rest);
      break;
    }
    const at = Math.min(...starts);
    html += plain(rest.slice(0, at));
    rest = rest.slice(at);
    if (rest.startsWith("<!--")) {
      const end = rest.indexOf("-->");
      const stop = end === -1 ? rest.length : end + 3;
      html += span("wx-comment", rest.slice(0, stop));
      rest = rest.slice(stop);
    } else if (rest.startsWith("[[")) {
      const end = rest.indexOf("]]");
      const stop = end === -1 ? rest.length : end + 2;
      html += span("wx-link", rest.slice(0, stop));
      rest = rest.slice(stop);
    } else {
      const end = rest.indexOf("}}");
      html += span("wx-punct", "{{");
      if (end === -1) {
        html += templateInner(rest.slice(2));
        rest = "";
      } else {
        html += templateInner(rest.slice(2, end));
        html += span("wx-punct", "}}");
        rest = rest.slice(end + 2);
      }
    }
  }
  return html;
}

/** A leading measurement in a parameter value, unit included. */
const MEASUREMENT =
  /^(\s*)(-?[\d][\d.,]*[ \t]*(?:g\/mol|mg\/mol|mol\/L|mmol\/L|g\/cm3|g\/cm³|g\/ml|g\/L|°C|°F|mmHg|ppm|px|%|mg|kg|mol|g|mL|L|K)?)(?=$|[\s(])/;

/** Highlight one parameter value, measurement first. */
function highlightValue(value: string): string {
  const match = MEASUREMENT.exec(value);
  if (match === null) return highlightInline(value);
  const [, lead, measure] = match;
  const rest = value.slice(match[0].length);
  return `${plain(lead)}${span("wx-number", measure)}${highlightInline(rest)}`;
}

/** Highlight one source line, section lines wrapped whole. */
function highlightLine(line: string): string {
  if (line.trim() === "") return plain(line);

  const comment = /^<!--\s*(.+?)\s*-->$/.exec(line);
  if (comment !== null) return sectionLine(sectionKind(comment[1] ?? ""), plain(line));

  if (/^==.*==$/.test(line)) return sectionLine("license", plain(line));

  if (/^\}\}\s*$/.test(line)) return span("wx-punct", line);

  const open = /^\{\{([^{}|]+)$/.exec(line);
  if (open !== null) return `${span("wx-punct", "{{")}${span("wx-template", open[1] ?? "")}`;

  const param = /^(\s*\|\s*)([^=|]+?)(\s*=\s*)(.*)$/.exec(line);
  if (param !== null) {
    const [, pipe, name, equals, value] = param;
    const html = `${span("wx-punct", pipe)}${span("wx-param", name)}${span("wx-punct", equals)}${highlightValue(value)}`;
    if (/^Section\d+$/.test(name.trim())) {
      const called = /^\{\{\s*([^{}|]+)/.exec(value);
      return sectionLine(sectionKind(called?.[1] ?? ""), html);
    }
    return html;
  }

  return highlightInline(line);
}

/** Highlight generated wikitext, line by line, text preserved exactly. */
export function highlightWikitext(text: string): string {
  return text.split("\n").map(highlightLine).join("\n");
}
