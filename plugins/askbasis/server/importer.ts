import { createHash } from "node:crypto";
import { QueryTypes, Sequelize } from "sequelize";
import Logger from "@server/logging/Logger";
import pluginEnv from "./env";
import * as store from "./store";
import type { Image, Source, Step } from "./store";

/**
 * One-off copy of chats, feedback and Insights history from the old
 * standalone basis-chat database. Runs at start-up while
 * ASK_BASIS_IMPORT_DATABASE_URL is set. The old database is only read, and
 * rows that were already copied are skipped, so running it again is safe.
 */

type OldPart = {
  type?: string;
  text?: string;
  mediaType?: string;
  url?: string;
  title?: string;
  input?: { query?: string };
  output?: { title?: string; url?: string };
};

/** A stable UUID for an old message id, so re-runs map to the same row. */
export function messageUuid(threadId: string, oldId: string) {
  const hex = createHash("sha1").update(`${threadId}:${oldId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Turns the old message format (a list of parts) into the new columns. */
export function convertParts(parts: unknown) {
  const text: string[] = [];
  const images: Image[] = [];
  const sources: Source[] = [];
  const steps: Step[] = [];
  const addSource = (source: Source) => {
    if (source.url && !sources.some((s) => s.url === source.url)) {
      sources.push(source);
    }
  };
  for (const part of (Array.isArray(parts) ? parts : []) as OldPart[]) {
    if (part.type === "text" && part.text) {
      text.push(part.text);
    } else if (part.type === "file" && part.mediaType?.startsWith("image/")) {
      const url = part.url ?? "";
      const comma = url.indexOf(",");
      if (url.startsWith("data:") && comma > 0) {
        images.push({ mediaType: part.mediaType, data: url.slice(comma + 1) });
      }
    } else if (part.type === "source-url" && part.url) {
      addSource({ url: part.url, title: part.title || part.url, kind: "web" });
    } else if (part.type === "tool-wiki_search") {
      steps.push({
        kind: "search",
        label: "Searching the wiki",
        detail: part.input?.query ?? "",
      });
    } else if (part.type === "tool-wiki_browse") {
      steps.push({ kind: "browse", label: "Browsing the wiki" });
    } else if (part.type === "tool-wiki_read" && part.output?.title) {
      steps.push({ kind: "read", label: "Reading", detail: part.output.title });
      addSource({
        url: part.output.url ?? "",
        title: part.output.title,
        kind: "wiki",
      });
    } else if (part.type === "tool-web_search") {
      steps.push({
        kind: "web",
        label: "Searching the web",
        detail: part.input?.query ?? "",
      });
    }
  }
  return { text: text.join("\n\n").trim(), images, sources, steps };
}

export async function importFromBasisChat(url: string) {
  const old = new Sequelize(url, {
    logging: false,
    dialectOptions: /sslmode=require/.test(url)
      ? { ssl: { rejectUnauthorized: false } }
      : {},
  });
  // Rows come back with the old snake_case column names.
  const read = (sql: string) =>
    old.query(sql, { type: QueryTypes.SELECT }) as Promise<
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      Record<string, any>[]
    >;
  await old.authenticate();
  const counts = { threads: 0, messages: 0, feedback: 0, turns: 0, skipped: 0 };
  try {
    const users = new Set(
      (await store.rows<{ id: string }>(`SELECT "id"::text FROM users`)).map(
        (row) => row.id
      )
    );
    const already = async (table: string, id: string) =>
      (await store.rows(`SELECT 1 FROM ${table} WHERE "id" = :id`, { id }))
        .length > 0;

    const kept = new Set<string>();
    for (const t of await read(`SELECT * FROM threads ORDER BY created_at`)) {
      if (!users.has(t.user_id)) {
        counts.skipped++;
        continue;
      }
      kept.add(t.id);
      if (await already("ask_basis_threads", t.id)) {
        continue;
      }
      await store.run(
        `INSERT INTO ask_basis_threads
           ("id","teamId","userId","title","titleIsAutomatic","status","archivedAt","createdAt","updatedAt")
         VALUES (:id,:teamId,:userId,:title,false,'idle',:archivedAt,:createdAt,:updatedAt)`,
        {
          id: t.id,
          teamId: t.team_id,
          userId: t.user_id,
          title: t.title,
          archivedAt: t.archived ? t.updated_at : null,
          createdAt: t.created_at,
          updatedAt: t.updated_at,
        }
      );
      counts.threads++;
    }

    for (const m of await read(
      `SELECT * FROM messages ORDER BY thread_id, seq`
    )) {
      const id = messageUuid(m.thread_id, m.id);
      if (
        !kept.has(m.thread_id) ||
        (m.role !== "user" && m.role !== "assistant") ||
        (await already("ask_basis_messages", id))
      ) {
        continue;
      }
      const converted = convertParts(m.parts);
      await store.run(
        `INSERT INTO ask_basis_messages
           ("id","threadId","seq","role","text","images","sources","steps","metadata","createdAt")
         VALUES (:id,:threadId,:seq,:role,:text,:images::jsonb,:sources::jsonb,:steps::jsonb,:metadata::jsonb,:createdAt)
         ON CONFLICT DO NOTHING`,
        {
          id,
          threadId: m.thread_id,
          seq: m.seq,
          role: m.role,
          text: converted.text,
          images: JSON.stringify(converted.images),
          sources: JSON.stringify(converted.sources),
          steps: JSON.stringify(converted.steps),
          metadata: JSON.stringify(
            m.metadata?.detailed ? { detailed: true } : {}
          ),
          createdAt: m.created_at,
        }
      );
      counts.messages++;
    }

    for (const f of await read(`SELECT * FROM feedback`)) {
      if (
        !kept.has(f.thread_id) ||
        (await already("ask_basis_feedback", f.id))
      ) {
        continue;
      }
      await store.run(
        `INSERT INTO ask_basis_feedback ("id","threadId","messageId","userId","rating","note","createdAt")
         VALUES (:id,:threadId,:messageId,:userId,:rating,:note,:createdAt)
         ON CONFLICT DO NOTHING`,
        {
          id: f.id,
          threadId: f.thread_id,
          messageId: messageUuid(f.thread_id, f.message_id),
          userId: f.user_id,
          rating: f.rating,
          note: f.note,
          createdAt: f.created_at,
        }
      );
      counts.feedback++;
    }

    for (const t of await read(`SELECT * FROM turns ORDER BY created_at`)) {
      if (await already("ask_basis_turns", t.id)) {
        continue;
      }
      await store.run(
        `INSERT INTO ask_basis_turns
           ("id","teamId","threadId","messageId","userId","userName","question","answerPreview",
            "docs","searches","webSearch","detailed","answeredFromWiki","model","inputTokens","outputTokens",
            "cacheReadTokens","cacheWriteTokens","costUsd","createdAt")
         VALUES (:id,:teamId,:threadId,:messageId,:userId,:userName,:question,:answerPreview,
            :docs::jsonb,:searches::jsonb,:webSearch,:detailed,:answeredFromWiki,:model,:inputTokens,:outputTokens,
            :cacheReadTokens,:cacheWriteTokens,:costUsd,:createdAt)`,
        {
          id: t.id,
          teamId: t.team_id,
          threadId: kept.has(t.thread_id) ? t.thread_id : null,
          messageId: messageUuid(t.thread_id, t.message_id),
          userId: t.user_id,
          userName: t.user_name,
          question: t.question,
          answerPreview: t.answer_preview,
          docs: JSON.stringify(t.docs ?? []),
          searches: JSON.stringify(t.searches ?? []),
          webSearch: (t.connectors ?? []).includes("web"),
          detailed: /sonnet|opus/.test(t.model ?? ""),
          answeredFromWiki: t.answered_from_wiki,
          model: t.model,
          inputTokens: t.input_tokens,
          outputTokens: t.output_tokens,
          cacheReadTokens: t.cache_read_tokens,
          cacheWriteTokens: t.cache_write_tokens,
          costUsd: t.cost_usd,
          createdAt: t.created_at,
        }
      );
      counts.turns++;
    }
  } finally {
    await old.close();
  }
  return counts;
}

/** Called once at start-up. Never lets a failed copy stop the server. */
export function importOnStartup() {
  const url = pluginEnv.ASK_BASIS_IMPORT_DATABASE_URL;
  if (!url) {
    return;
  }
  setTimeout(() => {
    importFromBasisChat(url)
      .then((counts) =>
        Logger.info(
          "lifecycle",
          "Ask Basis import from basis-chat finished",
          counts
        )
      )
      .catch((err) =>
        Logger.error("Ask Basis import from basis-chat failed", err as Error)
      );
  }, 15_000);
}
