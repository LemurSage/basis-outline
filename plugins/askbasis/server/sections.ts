/**
 * Reading only the relevant parts of a long wiki document.
 *
 * A document is split at its headings. For a long document the model gets
 * the outline (every heading, numbered) plus the sections that match what
 * it is looking for, and can open any other section by number. Short
 * documents are returned whole.
 */

export type Section = {
  /** 0 is the text before the first heading; headings are numbered from 1. */
  n: number;
  level: number;
  heading: string;
  /** Parent headings, outermost first. */
  path: string[];
  text: string;
};

/** Documents at or under this size are always returned whole. */
export const WHOLE_DOC_CHARS = 6_000;
/** Budget for the matching sections of a long document. */
export const SECTION_BUDGET_CHARS = 9_000;

const STOP = new Set(
  "a an and are as at be but by can do does for from has have how i if in is it its me my of on or our should that the their them then there these this to us was we what when where which who why will with you your about into than also".split(
    " "
  )
);

export function splitSections(markdown: string): Section[] {
  const lines = markdown.split("\n");
  const sections: Section[] = [
    { n: 0, level: 0, heading: "", path: [], text: "" },
  ];
  const stack: { level: number; heading: string }[] = [];
  let fence: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    sections[sections.length - 1].text = buf.join("\n").trim();
    buf = [];
  };
  for (const line of lines) {
    const f = line.match(/^\s*(```|~~~)/);
    if (f) {
      fence = fence === null ? f[1] : fence === f[1] ? null : fence;
    }
    const h = fence === null ? line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/) : null;
    if (!h) {
      buf.push(line);
      continue;
    }
    flush();
    const level = h[1].length;
    while (stack.length && stack[stack.length - 1].level >= level) {
      stack.pop();
    }
    const heading = h[2].replace(/[*_`]/g, "").trim();
    sections.push({
      n: sections.length,
      level,
      heading,
      path: stack.map((s) => s.heading),
      text: "",
    });
    stack.push({ level, heading });
  }
  flush();
  return sections;
}

/** Crude stemming so "refunded" and "refunds" both match "refund". */
export function stem(word: string): string {
  if (word.length <= 4 || /[\d*$#/.-]/.test(word)) {
    return word;
  }
  return word.replace(/(ing|ed|es|s)$/u, "");
}

export function keywords(query: string): string[] {
  const words = query
    .toLowerCase()
    .split(/[^\p{L}\p{N}*$#/.-]+/u)
    .map((w) => w.replace(/^[.\-/]+|[.\-/]+$/g, ""))
    .filter((w) => w.length > 1 && !STOP.has(w));
  return [...new Set(words)];
}

function count(haystack: string, needle: string): number {
  let c = 0;
  for (
    let i = haystack.indexOf(needle);
    i !== -1;
    i = haystack.indexOf(needle, i + needle.length)
  ) {
    c++;
  }
  return c;
}

/** Higher is more relevant. Heading matches count much more than body matches. */
export function scoreSection(s: Section, terms: string[]): number {
  if (!terms.length) {
    return 0;
  }
  const head = [...s.path, s.heading].join(" ").toLowerCase();
  const own = s.heading.toLowerCase();
  const body = s.text.toLowerCase();
  let score = 0;
  let distinct = 0;
  for (const t of terms) {
    const inOwn = own.includes(t);
    const inHead = head.includes(t);
    const inBody = Math.min(count(body, t), 5);
    if (inOwn || inHead || inBody) {
      distinct++;
    }
    score += (inOwn ? 8 : inHead ? 3 : 0) + inBody;
  }
  // Sections that cover several of the terms beat one term repeated often.
  return score * (1 + distinct);
}

export type Selection = {
  whole: boolean;
  outline: string;
  picked: Section[];
  totalSections: number;
};

const outlineOf = (sections: Section[]) =>
  sections
    .filter((s) => s.n > 0)
    .map(
      (s) =>
        `${"  ".repeat(Math.max(0, s.level - 1))}${s.n}. ${s.heading} (${s.text.length.toLocaleString("en-US")} chars)`
    )
    .join("\n");

export function selectSections(
  markdown: string,
  opts: {
    query?: string;
    extraTerms?: string[];
    sections?: number[];
    full?: boolean;
    budget?: number;
  }
): Selection {
  const sections = splitSections(markdown);
  const headings = sections.filter((s) => s.n > 0);
  const outline = outlineOf(sections);
  const total = headings.length;

  // Short documents, documents without headings, or an explicit request.
  if (opts.full || markdown.length <= WHOLE_DOC_CHARS || total < 2) {
    return {
      whole: true,
      outline,
      picked: sections.filter((s) => s.text || s.n > 0),
      totalSections: total,
    };
  }

  const budget = opts.budget ?? SECTION_BUDGET_CHARS;
  const picked = new Map<number, Section>();
  let used = 0;
  const add = (s: Section | undefined, force = false) => {
    if (!s || picked.has(s.n)) {
      return;
    }
    if (!force && used > 0 && used + s.text.length > budget) {
      return;
    }
    picked.set(s.n, s);
    used += s.text.length;
  };

  if (opts.sections?.length) {
    // The model asked for specific sections: give exactly those, plus their
    // sub-sections while they fit.
    for (const n of opts.sections) {
      const s = sections[n];
      if (!s) {
        continue;
      }
      add(s, true);
      for (
        let i = n + 1;
        i < sections.length && sections[i].level > s.level;
        i++
      ) {
        add(sections[i]);
      }
    }
  } else {
    const terms = [
      ...new Set(
        [...keywords(opts.query ?? ""), ...(opts.extraTerms ?? [])]
          .map((t) => stem(t.toLowerCase()))
          .filter((t) => t.length > 1)
      ),
    ];
    const ranked = sections
      .map((s) => ({ s, score: scoreSection(s, terms) }))
      .filter((x) => x.score > 0 && (x.s.text || x.s.n > 0))
      .sort((a, b) => b.score - a.score || a.s.n - b.s.n);
    for (const { s } of ranked) {
      add(s, picked.size === 0);
      // A heading with almost no text of its own is only useful with its children.
      if (s.text.length < 200) {
        for (
          let i = s.n + 1;
          i < sections.length && sections[i].level > s.level;
          i++
        ) {
          add(sections[i]);
        }
      }
      if (used >= budget) {
        break;
      }
    }
    // Nothing matched: give the opening of the document so the model can orient.
    if (!picked.size) {
      add(sections[0], true);
      add(sections[1]);
    }
    // The introduction often holds definitions; include it when it is small.
    if (sections[0].text && sections[0].text.length <= 1200) {
      add(sections[0]);
    }
  }

  return {
    whole: false,
    outline,
    picked: [...picked.values()].sort((a, b) => a.n - b.n),
    totalSections: total,
  };
}

export function renderSection(s: Section): string {
  if (s.n === 0) {
    return s.text;
  }
  const crumb = s.path.length ? `${s.path.join(" › ")} › ` : "";
  return `[Section ${s.n}: ${crumb}${s.heading}]\n${"#".repeat(Math.max(1, s.level))} ${s.heading}\n\n${s.text}`.trim();
}
