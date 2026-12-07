import { createHash, randomBytes } from "node:crypto";
import type { User } from "@server/models";
import { complete } from "./anthropic";
import env from "./env";
import * as store from "./store";

/**
 * What agents asked and what it cost. Visible only to the people listed in
 * ASK_BASIS_INSIGHTS_EMAILS, and to Claude through the log connector.
 */

export function canSeeInsights(user: User) {
  const allowed = env.ASK_BASIS_INSIGHTS_EMAILS.split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return !!user.email && allowed.includes(user.email.toLowerCase());
}

const clampDays = (days?: number) => Math.min(Math.max(days ?? 30, 1), 365);

export async function getSummary(teamId: string, days?: number) {
  const params = { teamId, days: clampDays(days) };
  const since = `"teamId" = :teamId AND "createdAt" > now() - make_interval(days => :days)`;
  const [[totals], people, daily, docs, models] = await Promise.all([
    store.rows<Record<string, number>>(
      `SELECT count(*)::int AS "questions",
              count(DISTINCT "userId")::int AS "people",
              count(*) FILTER (WHERE NOT "answeredFromWiki")::int AS "notFromWiki",
              count(*) FILTER (WHERE "detailed")::int AS "detailed",
              COALESCE(sum("costUsd"), 0)::float AS "costUsd",
              COALESCE(sum("inputTokens"), 0)::int AS "inputTokens",
              COALESCE(sum("outputTokens"), 0)::int AS "outputTokens",
              COALESCE(sum("cacheReadTokens"), 0)::int AS "cacheReadTokens"
       FROM ask_basis_turns WHERE ${since}`,
      params
    ),
    store.rows(
      `SELECT "userId", max("userName") AS "userName", count(*)::int AS "questions",
              COALESCE(sum("costUsd"), 0)::float AS "costUsd", max("createdAt") AS "lastAskedAt"
       FROM ask_basis_turns WHERE ${since}
       GROUP BY "userId" ORDER BY "questions" DESC`,
      params
    ),
    store.rows(
      `SELECT to_char(date_trunc('day', "createdAt"), 'YYYY-MM-DD') AS "day",
              count(*)::int AS "questions", COALESCE(sum("costUsd"), 0)::float AS "costUsd"
       FROM ask_basis_turns WHERE ${since}
       GROUP BY 1 ORDER BY 1`,
      params
    ),
    store.rows(
      `SELECT d->>'id' AS "id", max(d->>'title') AS "title", max(d->>'url') AS "url",
              count(*)::int AS "uses"
       FROM ask_basis_turns, jsonb_array_elements("docs") AS d
       WHERE ${since}
       GROUP BY 1 ORDER BY "uses" DESC LIMIT 20`,
      params
    ),
    store.rows(
      `SELECT "model", count(*)::int AS "questions", COALESCE(sum("costUsd"), 0)::float AS "costUsd"
       FROM ask_basis_turns WHERE ${since} GROUP BY 1 ORDER BY 2 DESC`,
      params
    ),
  ]);
  return { days: params.days, totals, people, daily, docs, models };
}

export async function listQuestions(
  teamId: string,
  opts: {
    days?: number;
    userName?: string;
    query?: string;
    notFromWiki?: boolean;
    limit?: number;
    offset?: number;
  } = {}
) {
  return store.rows(
    `SELECT t."id", t."threadId", t."userName", t."question", t."answerPreview",
            t."docs", t."searches", t."webSearch", t."detailed", t."answeredFromWiki",
            t."model", t."costUsd", t."createdAt",
            (SELECT f."rating" FROM ask_basis_feedback f
              WHERE f."messageId" = t."messageId" LIMIT 1) AS "rating"
     FROM ask_basis_turns t
     WHERE t."teamId" = :teamId
       AND t."createdAt" > now() - make_interval(days => :days)
       ${opts.userName ? `AND t."userName" ILIKE :userName` : ""}
       ${opts.query ? `AND t."question" ILIKE :query` : ""}
       ${opts.notFromWiki ? `AND NOT t."answeredFromWiki"` : ""}
     ORDER BY t."createdAt" DESC
     LIMIT :limit OFFSET :offset`,
    {
      teamId,
      days: clampDays(opts.days),
      userName: `%${opts.userName ?? ""}%`,
      query: `%${opts.query ?? ""}%`,
      limit: Math.min(Math.max(opts.limit ?? 50, 1), 200),
      offset: Math.max(opts.offset ?? 0, 0),
    }
  );
}

/** The full chat a question belongs to, for review. */
export async function getConversation(teamId: string, threadId: string) {
  const [thread] = await store.rows<{ id: string; title: string }>(
    `SELECT t."id", t."title", u."name" AS "userName", t."createdAt"
     FROM ask_basis_threads t JOIN users u ON u."id" = t."userId"
     WHERE t."id" = :threadId AND t."teamId" = :teamId`,
    { threadId, teamId }
  );
  if (!thread) {
    return undefined;
  }
  const messages = await store.rows(
    `SELECT "role", "text", "sources", "steps", "metadata", "createdAt"
     FROM ask_basis_messages WHERE "threadId" = :threadId ORDER BY "seq"`,
    { threadId }
  );
  return { ...thread, messages };
}

// Suggested articles to write or amend

export async function listSuggestions(teamId: string) {
  return store.rows(
    `SELECT * FROM ask_basis_suggestions
     WHERE "teamId" = :teamId AND "status" = 'open'
     ORDER BY "askedCount" DESC, "createdAt" DESC`,
    { teamId }
  );
}

export async function setSuggestionStatus(
  teamId: string,
  id: string,
  status: "done" | "dismissed"
) {
  await store.run(
    `UPDATE ask_basis_suggestions SET "status" = :status
     WHERE "id" = :id AND "teamId" = :teamId`,
    { id, teamId, status }
  );
}

/** Reads recent questions and proposes wiki articles to write or amend. */
export async function generateSuggestions(teamId: string, days?: number) {
  const questions = (await listQuestions(teamId, {
    days,
    limit: 200,
  })) as {
    question: string;
    answeredFromWiki: boolean;
    docs: { title: string }[];
    rating: string | null;
  }[];
  if (!questions.length) {
    return [];
  }
  const lines = questions.map(
    (q, i) =>
      `${i + 1}. ${q.question.replace(/\s+/g, " ").slice(0, 300)} | wiki: ${
        q.answeredFromWiki
          ? q.docs.map((d) => d.title).join("; ")
          : "nothing found"
      }${q.rating === "down" ? " | marked unhelpful" : ""}`
  );
  const { text } = await complete({
    model: env.ASK_BASIS_DETAILED_MODEL,
    maxTokens: 2000,
    system:
      'You review questions that staff asked an internal wiki assistant. Propose up to 8 wiki changes that would have answered them better. Group similar questions. Reply with JSON only: an array of {"kind":"write"|"amend","title":string,"documentTitle":string|null,"reason":string,"examples":string[],"askedCount":number}. "write" is a new article; "amend" names the existing document in documentTitle. Keep reason to one sentence.',
    prompt: lines.join("\n"),
  });
  let parsed: Record<string, unknown>[] = [];
  try {
    parsed = JSON.parse(
      text.slice(text.indexOf("["), text.lastIndexOf("]") + 1)
    );
  } catch {
    return listSuggestions(teamId);
  }
  await store.run(
    `DELETE FROM ask_basis_suggestions WHERE "teamId" = :teamId AND "status" = 'open'`,
    { teamId }
  );
  for (const item of parsed.slice(0, 8)) {
    await store.run(
      `INSERT INTO ask_basis_suggestions
         ("id", "teamId", "kind", "title", "documentTitle", "reason", "examples", "askedCount")
       VALUES (:id, :teamId, :kind, :title, :documentTitle, :reason, :examples::jsonb, :askedCount)`,
      {
        id: store.newId(),
        teamId,
        kind: item.kind === "amend" ? "amend" : "write",
        title: String(item.title ?? "").slice(0, 200),
        documentTitle: item.documentTitle ? String(item.documentTitle) : null,
        reason: String(item.reason ?? "").slice(0, 500),
        examples: JSON.stringify(
          Array.isArray(item.examples) ? item.examples.slice(0, 5) : []
        ),
        askedCount: Number(item.askedCount) || 0,
      }
    );
  }
  return listSuggestions(teamId);
}

// The log connector: a secret link that lets Claude read the questions

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function getConnection(teamId: string) {
  const [connection] = await store.rows<{
    id: string;
    createdAt: string;
    lastUsedAt: string | null;
  }>(
    `SELECT "id", "createdAt", "lastUsedAt" FROM ask_basis_log_connections
     WHERE "teamId" = :teamId AND "revokedAt" IS NULL
     ORDER BY "createdAt" DESC LIMIT 1`,
    { teamId }
  );
  return connection;
}

export async function revokeConnections(teamId: string) {
  await store.run(
    `UPDATE ask_basis_log_connections SET "revokedAt" = now()
     WHERE "teamId" = :teamId AND "revokedAt" IS NULL`,
    { teamId }
  );
}

/** Replaces any existing link. The secret is shown once and never stored. */
export async function createConnection(user: User) {
  await revokeConnections(user.teamId);
  const token = randomBytes(32).toString("base64url");
  await store.run(
    `INSERT INTO ask_basis_log_connections ("id", "teamId", "createdById", "tokenHash")
     VALUES (:id, :teamId, :createdById, :tokenHash)`,
    {
      id: store.newId(),
      teamId: user.teamId,
      createdById: user.id,
      tokenHash: hash(token),
    }
  );
  return token;
}

export async function teamForToken(token: string) {
  const [connection] = await store.rows<{ id: string; teamId: string }>(
    `SELECT "id", "teamId" FROM ask_basis_log_connections
     WHERE "tokenHash" = :tokenHash AND "revokedAt" IS NULL`,
    { tokenHash: hash(token) }
  );
  if (connection) {
    void store.run(
      `UPDATE ask_basis_log_connections SET "lastUsedAt" = now() WHERE "id" = :id`,
      { id: connection.id }
    );
  }
  return connection?.teamId;
}
