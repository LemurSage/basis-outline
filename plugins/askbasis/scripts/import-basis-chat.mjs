/* oxlint-disable no-console */
/**
 * One-off copy of chats, feedback and Insights history from the old
 * standalone basis-chat database into Outline's database.
 *
 *   OLD_DATABASE_URL=postgres://…/basis-chat DATABASE_URL=postgres://…/outline \
 *     node plugins/askbasis/scripts/import-basis-chat.mjs [--dry-run]
 *
 * Safe to run more than once: rows that were already copied are skipped.
 * The old database is only read, never changed.
 */
import { createHash } from "node:crypto";
import pg from "pg";

const dryRun = process.argv.includes("--dry-run");
const { OLD_DATABASE_URL, DATABASE_URL } = process.env;
if (!OLD_DATABASE_URL || !DATABASE_URL) {
  console.error("Set OLD_DATABASE_URL and DATABASE_URL");
  process.exit(1);
}

const ssl = (url) =>
  /sslmode=disable|localhost|127\.0\.0\.1|\.railway\.internal/.test(url) ||
  process.env.PGSSLMODE === "disable"
    ? false
    : { rejectUnauthorized: false };
const oldDb = new pg.Client({
  connectionString: OLD_DATABASE_URL,
  ssl: ssl(OLD_DATABASE_URL),
});
const newDb = new pg.Client({
  connectionString: DATABASE_URL,
  ssl: ssl(DATABASE_URL),
});

/** A stable UUID for an old message id, so re-runs map to the same row. */
function messageUuid(threadId, oldId) {
  const hex = createHash("sha1").update(`${threadId}:${oldId}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Turns the old message format (a list of parts) into the new columns. */
export function convertParts(parts) {
  const text = [];
  const images = [];
  const sources = [];
  const steps = [];
  const addSource = (source) => {
    if (source.url && !sources.some((s) => s.url === source.url)) {
      sources.push(source);
    }
  };
  for (const part of Array.isArray(parts) ? parts : []) {
    if (part.type === "text" && part.text) {
      text.push(part.text);
    } else if (
      part.type === "file" &&
      String(part.mediaType).startsWith("image/")
    ) {
      const url = String(part.url ?? "");
      const comma = url.indexOf(",");
      if (url.startsWith("data:") && comma > 0) {
        images.push({ mediaType: part.mediaType, data: url.slice(comma + 1) });
      }
    } else if (part.type === "source-url") {
      addSource({ url: part.url, title: part.title || part.url, kind: "web" });
    } else if (part.type === "tool-wiki_search") {
      steps.push({
        kind: "search",
        label: "Searching the wiki",
        detail: String(part.input?.query ?? ""),
      });
    } else if (part.type === "tool-wiki_browse") {
      steps.push({ kind: "browse", label: "Browsing the wiki" });
    } else if (part.type === "tool-wiki_read" && part.output?.title) {
      steps.push({ kind: "read", label: "Reading", detail: part.output.title });
      addSource({
        url: part.output.url,
        title: part.output.title,
        kind: "wiki",
      });
    } else if (part.type === "tool-web_search") {
      steps.push({
        kind: "web",
        label: "Searching the web",
        detail: String(part.input?.query ?? ""),
      });
    }
  }
  return { text: text.join("\n\n").trim(), images, sources, steps };
}

async function main() {
  await oldDb.connect();
  await newDb.connect();
  const counts = {
    threads: 0,
    messages: 0,
    feedback: 0,
    turns: 0,
    skippedThreads: 0,
  };

  const users = new Set(
    (await newDb.query(`SELECT id::text FROM users`)).rows.map((r) => r.id)
  );
  const write = async (sql, values) => {
    if (dryRun) {
      return 1;
    }
    return (await newDb.query(sql, values)).rowCount;
  };

  const threads = (
    await oldDb.query(`SELECT * FROM threads ORDER BY created_at`)
  ).rows;
  const kept = new Set();
  for (const t of threads) {
    if (!users.has(t.user_id)) {
      counts.skippedThreads++;
      continue;
    }
    kept.add(t.id);
    counts.threads += await write(
      `INSERT INTO ask_basis_threads ("id","teamId","userId","title","titleIsAutomatic","status","archivedAt","createdAt","updatedAt")
       VALUES ($1,$2,$3,$4,false,'idle',$5,$6,$7) ON CONFLICT ("id") DO NOTHING`,
      [
        t.id,
        t.team_id,
        t.user_id,
        t.title,
        t.archived ? t.updated_at : null,
        t.created_at,
        t.updated_at,
      ]
    );
  }

  const messages = (
    await oldDb.query(`SELECT * FROM messages ORDER BY thread_id, seq`)
  ).rows;
  for (const m of messages) {
    if (
      !kept.has(m.thread_id) ||
      (m.role !== "user" && m.role !== "assistant")
    ) {
      continue;
    }
    const converted = convertParts(m.parts);
    const metadata = m.metadata?.detailed ? { detailed: true } : {};
    counts.messages += await write(
      `INSERT INTO ask_basis_messages ("id","threadId","seq","role","text","images","sources","steps","metadata","createdAt")
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,$10) ON CONFLICT DO NOTHING`,
      [
        messageUuid(m.thread_id, m.id),
        m.thread_id,
        m.seq,
        m.role,
        converted.text,
        JSON.stringify(converted.images),
        JSON.stringify(converted.sources),
        JSON.stringify(converted.steps),
        JSON.stringify(metadata),
        m.created_at,
      ]
    );
  }

  const feedback = (await oldDb.query(`SELECT * FROM feedback`)).rows;
  for (const f of feedback) {
    if (!kept.has(f.thread_id)) {
      continue;
    }
    counts.feedback += await write(
      `INSERT INTO ask_basis_feedback ("id","threadId","messageId","userId","rating","note","createdAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [
        f.id,
        f.thread_id,
        messageUuid(f.thread_id, f.message_id),
        f.user_id,
        f.rating,
        f.note,
        f.created_at,
      ]
    );
  }

  const turns = (await oldDb.query(`SELECT * FROM turns ORDER BY created_at`))
    .rows;
  for (const t of turns) {
    counts.turns += await write(
      `INSERT INTO ask_basis_turns ("id","teamId","threadId","messageId","userId","userName","question","answerPreview",
         "docs","searches","webSearch","detailed","answeredFromWiki","model","inputTokens","outputTokens",
         "cacheReadTokens","cacheWriteTokens","costUsd","createdAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
       ON CONFLICT ("id") DO NOTHING`,
      [
        t.id,
        t.team_id,
        kept.has(t.thread_id) ? t.thread_id : null,
        messageUuid(t.thread_id, t.message_id),
        t.user_id,
        t.user_name,
        t.question,
        t.answer_preview,
        JSON.stringify(t.docs ?? []),
        JSON.stringify(t.searches ?? []),
        (t.connectors ?? []).includes("web"),
        /sonnet|opus/.test(t.model ?? ""),
        t.answered_from_wiki,
        t.model,
        t.input_tokens,
        t.output_tokens,
        t.cache_read_tokens,
        t.cache_write_tokens,
        t.cost_usd,
        t.created_at,
      ]
    );
  }

  console.log(dryRun ? "Dry run, nothing written:" : "Copied:", counts);
  await oldDb.end();
  await newDb.end();
}

if (process.argv[1]?.endsWith("import-basis-chat.mjs")) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
