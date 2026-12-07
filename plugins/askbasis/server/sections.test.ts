import { describe, expect, it } from "vitest";
import { estimateCostUsd } from "./cost";
import { quickTitle, systemPrompt } from "./prompt";
import { keywords, selectSections, splitSections, stem } from "./sections";

const long = (word: string) => `${word} `.repeat(900);

const doc = [
  "Intro text.",
  "## Voeja (BRL) E58M",
  `Printers W*AT. ${long("alpha")}`,
  "## Refund policy",
  `Refunds are processed in 7 days. ${long("beta")}`,
  "### Exceptions",
  "No refunds on voided tickets.",
  "## Contacts",
  long("gamma"),
].join("\n\n");

describe("sections", () => {
  it("splits at headings and tracks parents", () => {
    const sections = splitSections(doc);
    expect(sections.map((s) => s.heading)).toEqual([
      "",
      "Voeja (BRL) E58M",
      "Refund policy",
      "Exceptions",
      "Contacts",
    ]);
    expect(sections[3].path).toEqual(["Refund policy"]);
  });

  it("returns short documents whole", () => {
    expect(selectSections("## A\n\nshort\n\n## B\n\nshort", {}).whole).toBe(
      true
    );
  });

  it("picks the sections that match the query", () => {
    const selection = selectSections(doc, { query: "E58M printers" });
    expect(selection.whole).toBe(false);
    expect(selection.picked.map((s) => s.heading)).toContain(
      "Voeja (BRL) E58M"
    );
    expect(selection.picked.map((s) => s.heading)).not.toContain("Contacts");
  });

  it("matches other forms of a word", () => {
    expect(stem("refunded")).toBe("refund");
    const selection = selectSections(doc, { query: "refunded" });
    expect(selection.picked.map((s) => s.heading)).toContain("Refund policy");
  });

  it("opens sections by number with their sub-sections", () => {
    const selection = selectSections(doc, { sections: [2] });
    expect(selection.picked.map((s) => s.n)).toEqual([2, 3]);
  });

  it("drops filler words from a query", () => {
    expect(keywords("what is the fee for E58M")).toEqual(["fee", "e58m"]);
  });
});

describe("prompt and cost", () => {
  it("switches rules for a detailed answer", () => {
    const base = { teamName: "Basis", userName: "Zain", webSearch: false };
    expect(systemPrompt(base)).toContain("Be concise");
    expect(systemPrompt({ ...base, detailed: true })).toContain(
      "more depth on that same question"
    );
    expect(systemPrompt({ ...base, webSearch: true })).toContain(
      "Web search is on"
    );
  });

  it("shortens long first questions into a title", () => {
    expect(quickTitle("   ")).toBe("New chat");
    expect(quickTitle("a ".repeat(60)).length).toBeLessThanOrEqual(60);
  });

  it("prices cached input lower than fresh input", () => {
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      webSearches: 0,
    };
    const fresh = estimateCostUsd("claude-haiku-5-5", usage);
    const cached = estimateCostUsd("claude-haiku-5-5", {
      ...usage,
      cacheReadTokens: 1_000_000,
    });
    expect(fresh).toBeCloseTo(0.1);
    expect(cached).toBeCloseTo(0.01);
  });
});
