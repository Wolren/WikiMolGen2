import { describe, expect, it } from "vitest";
import { highlightWikitext } from "./wikitext-highlight.js";

const DRUGBOX = [
  "{{Infobox drug",
  "| image = Aspirin-3D.png",
  "| width = 200px",
  "",
  "<!-- Clinical data -->",
  "| tradename = Aspirin",
  "| PubChem = 2244",
  "| CAS_number = 50-78-2",
  "| molecular_weight = 180.16 g/mol",
  "}}",
].join("\n");

const CHEMBOX = [
  "{{Chembox",
  "| ImageFile = Aspirin-3D.png",
  "|Section1={{Chembox Identifiers",
  "| CASNo = 50-78-2",
  "}}",
  "|Section6={{Chembox Hazards",
  "| HPhrases = {{H-phrases|302|319}}",
  "}}",
  "}}",
].join("\n");

const COMMONS = [
  "{{Information",
  "|description={{en|1=3D structure of aspirin generated with WikiMolGen 2}}",
  "|date=2026-12-13",
  "}}",
  "",
  "== License ==",
  "{{Self|cc-by-sa-4.0}}",
  "",
  "[[Category:Chemical structures]]",
].join("\n");

/** Strip tags the way a reader of the pane text sees the source. */
function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

describe("highlightWikitext", () => {
  it("keeps the source text exact in every block", () => {
    for (const source of [DRUGBOX, CHEMBOX, COMMONS]) {
      expect(textOf(highlightWikitext(source))).toBe(source);
    }
  });

  it("colours template names, parameters and measurements", () => {
    const html = highlightWikitext(DRUGBOX);
    expect(html).toContain('<span class="wx-template">Infobox drug</span>');
    expect(html).toContain('<span class="wx-param">molecular_weight</span>');
    expect(html).toContain('<span class="wx-number">180.16 g/mol</span>');
    expect(html).toContain('<span class="wx-number">200px</span>');
    expect(html).toContain('<span class="wx-number">2244</span>');
  });

  it("leaves a dashed identifier plain", () => {
    const html = highlightWikitext(DRUGBOX);
    expect(html).toContain('<span class="wx-param">CAS_number</span>');
    expect(html).not.toContain('<span class="wx-number">50</span>');
  });

  it("marks drugbox section comments by family", () => {
    const html = highlightWikitext(DRUGBOX);
    expect(html).toContain(
      '<span class="wx-section wx-section--pharmacology">&lt;!-- Clinical data --&gt;</span>',
    );
  });

  it("marks chembox section rows and nested templates", () => {
    const html = highlightWikitext(CHEMBOX);
    expect(html).toContain("wx-section wx-section--identifiers");
    expect(html).toContain("wx-section wx-section--hazards");
    expect(html).toContain('<span class="wx-template">Chembox Identifiers</span>');
    expect(html).toContain('<span class="wx-template">H-phrases</span>');
  });

  it("colours the Commons heading, licence call and category link", () => {
    const html = highlightWikitext(COMMONS);
    expect(html).toContain("wx-section wx-section--license");
    expect(html).toContain('<span class="wx-template">Information</span>');
    expect(html).toContain('<span class="wx-template">en</span>');
    expect(html).toContain('<span class="wx-param">1</span>');
    expect(html).toContain('<span class="wx-template">Self</span>');
    expect(html).toContain('<span class="wx-link">[[Category:Chemical structures]]</span>');
  });

  it("escapes markup in values", () => {
    const html = highlightWikitext("| IUPACName = a <b> & c");
    expect(html).toContain("a &lt;b&gt; &amp; c");
    expect(html).not.toContain("<b>");
  });
});
