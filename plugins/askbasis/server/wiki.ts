import env from "@server/env";
import { Collection, Document, type User } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import { authorize } from "@server/policies";
import SearchProviderManager from "@server/utils/SearchProviderManager";
import type { NavigationNode } from "@shared/types";
import { renderSection, selectSections, WHOLE_DOC_CHARS } from "./sections";

/**
 * The wiki tools the model can call. They run as the person asking, through
 * the same search and permission checks as Outline itself, so an answer
 * never includes a document that person couldn't open.
 */

const MAX_DOC_CHARS = 60_000;

export type ToolContext = {
  user: User;
  onSource: (source: { id: string; title: string; url: string }) => void;
  onSearch: (search: { query: string; hits: number }) => void;
};

export const wikiTools = [
  {
    name: "wiki_search",
    description:
      "Full-text search across every wiki document the user can access. Returns titles, ids and matching snippets. Use short keyword queries; call several times with different terms if needed.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Keywords, e.g. 'E58M Voeja BRL' or 'Cancel HC'",
        },
        limit: { type: "integer", minimum: 1, maximum: 15 },
      },
      required: ["query"],
    },
  },
  {
    name: "wiki_read",
    description:
      "Read a wiki document by id (from wiki_search). Short documents come back whole. For a long document you get its outline (numbered headings) plus the sections matching `query`; if the answer is not in those, call again with `sections` set to the heading numbers you need. Use before quoting steps, codes or numbers.",
    input_schema: {
      type: "object",
      properties: {
        id: { type: "string" },
        query: {
          type: "string",
          description:
            "What you are looking for in this document, as keywords (e.g. 'E58M printers fees'). Always set this on the first read.",
        },
        sections: {
          type: "array",
          items: { type: "integer", minimum: 0 },
          maxItems: 20,
          description:
            "Heading numbers from the outline to open. Use after a first read.",
        },
        full: {
          type: "boolean",
          description:
            "Return the whole document. Only when the user asks for a full summary or walkthrough of the document.",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "wiki_browse",
    description:
      "List wiki collections, or the document tree of one collection. Use when the user asks what exists, or when search finds nothing.",
    input_schema: {
      type: "object",
      properties: {
        collectionId: {
          type: "string",
          description: "Omit to list collections",
        },
      },
    },
  },
] as const;

const baseUrl = (user: User) => (user.team?.url ?? env.URL).replace(/\/$/, "");

const cleanContext = (context?: string) =>
  (context ?? "")
    .replace(/<\/?b>/g, "")
    .replace(/\s+/g, " ")
    .trim();

async function search(
  ctx: ToolContext,
  input: { query: string; limit?: number }
) {
  const { user } = ctx;
  const max = Math.min(Math.max(input.limit ?? 8, 1), 15);
  const provider = SearchProviderManager.getProvider();
  // Outline matches a multi-word query as a phrase, so if the exact phrase
  // finds nothing, retry with each meaningful word and merge.
  const words = input.query
    .split(/\s+/)
    .filter((word) => word.replace(/\W/g, "").length > 1);
  const queries = [input.query, ...(words.length > 1 ? words : [])];
  const seen = new Set<string>();
  const results: {
    id: string;
    title: string;
    url: string;
    snippet: string;
    matched: string;
  }[] = [];

  for (const query of queries) {
    if (query !== input.query && results.length >= max) {
      break;
    }
    const [hits, titles] = await Promise.all([
      provider
        .searchForUser(user, { query, limit: max })
        .then((response) => response.results)
        .catch(() => []),
      provider.searchTitlesForUser(user, { query, limit: 5 }).catch(() => []),
    ]);
    for (const hit of hits) {
      if (!seen.has(hit.document.id)) {
        seen.add(hit.document.id);
        results.push({
          id: hit.document.id,
          title: hit.document.title,
          url: baseUrl(user) + hit.document.path,
          snippet: cleanContext(hit.context),
          matched: query,
        });
      }
    }
    for (const document of titles) {
      if (!seen.has(document.id)) {
        seen.add(document.id);
        results.push({
          id: document.id,
          title: document.title,
          url: baseUrl(user) + document.path,
          snippet: "(title match)",
          matched: query,
        });
      }
    }
    if (query === input.query && results.length) {
      break;
    }
  }

  ctx.onSearch({ query: input.query, hits: results.length });
  return { query: input.query, results: results.slice(0, max * 2) };
}

async function read(
  ctx: ToolContext,
  input: { id: string; query?: string; sections?: number[]; full?: boolean }
) {
  const { user } = ctx;
  const document = await Document.findByPk(input.id, { userId: user.id });
  authorize(user, "read", document);

  const text = await DocumentHelper.toMarkdown(document, {
    includeTitle: false,
  });
  const url = baseUrl(user) + document.path;
  ctx.onSource({ id: document.id, title: document.title, url });

  const base = {
    id: document.id,
    title: document.title,
    url,
    updatedAt: document.updatedAt,
  };
  const selection = selectSections(text, input);

  if (selection.whole || text.length <= WHOLE_DOC_CHARS) {
    const truncated = text.length > MAX_DOC_CHARS;
    return {
      ...base,
      text: truncated ? text.slice(0, MAX_DOC_CHARS) : text,
      truncated,
    };
  }
  return {
    ...base,
    partial: true,
    shown: selection.picked.filter((s) => s.n > 0).map((s) => s.n),
    totalSections: selection.totalSections,
    outline: selection.outline,
    text: selection.picked.map(renderSection).join("\n\n"),
    note: "Only part of this document is shown. If the answer is not here, call wiki_read again with `sections` set to the numbers of the headings you need from the outline. Do not guess what the other sections say.",
  };
}

async function browse(ctx: ToolContext, input: { collectionId?: string }) {
  const { user } = ctx;
  // oxlint-disable-next-line access/no-direct-collection-ids -- the ids are needed to check the requested collection below
  const collectionIds = await user.collectionIds();

  if (!input.collectionId) {
    // oxlint-disable-next-line access/no-unsafe-find -- limited to the user's own readable collection ids
    const collections = await Collection.findAll({
      where: { id: collectionIds, teamId: user.teamId },
      order: [["name", "ASC"]],
    });
    return {
      collections: collections.map((collection) => ({
        id: collection.id,
        name: collection.name,
      })),
    };
  }

  if (!collectionIds.includes(input.collectionId)) {
    return { error: "Collection not found" };
  }
  const collection = await Collection.scope("withDocumentStructure").findByPk(
    input.collectionId
  );
  const flat = (nodes: NavigationNode[], depth = 0): string[] =>
    nodes.flatMap((node) => [
      `${"  ".repeat(depth)}- ${node.title} (id: ${node.id})`,
      ...flat(node.children ?? [], depth + 1),
    ]);
  const structure = collection ? await collection.structureFor(user) : [];
  return { tree: flat(structure).join("\n") };
}

/** Runs one tool call and returns what goes back to the model. */
export async function runWikiTool(
  ctx: ToolContext,
  name: string,
  input: Record<string, unknown>
): Promise<unknown> {
  try {
    switch (name) {
      case "wiki_search":
        return await search(ctx, input as { query: string; limit?: number });
      case "wiki_read":
        return await read(ctx, input as { id: string });
      case "wiki_browse":
        return await browse(ctx, input as { collectionId?: string });
      default:
        return { error: `Unknown tool ${name}` };
    }
  } catch (err) {
    return {
      error:
        err instanceof Error && err.message
          ? err.message
          : "The document could not be opened",
    };
  }
}
