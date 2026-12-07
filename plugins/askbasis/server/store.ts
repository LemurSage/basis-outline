import { randomUUID } from "node:crypto";
import { QueryTypes } from "sequelize";
import { sequelize } from "@server/storage/database";

/**
 * Storage for Ask Basis. Plain SQL against the plugin's own tables (see the
 * create-ask-basis migration) so the plugin adds nothing to Outline's models.
 */

export type Source = { url: string; title: string; kind: "wiki" | "web" };

export type Step = {
  kind: "search" | "read" | "browse" | "web";
  label: string;
  detail?: string;
};

export type Image = { mediaType: string; data: string };

export type Thread = {
  id: string;
  teamId: string;
  userId: string;
  title: string;
  titleIsAutomatic: boolean;
  status: "idle" | "running";
  createdAt: string;
  updatedAt: string;
};

export type Message = {
  id: string;
  threadId: string;
  seq: number;
  role: "user" | "assistant";
  text: string;
  images: Image[];
  sources: Source[];
  steps: Step[];
  metadata: Record<string, unknown>;
  createdAt: string;
};

type Replacements = Record<string, unknown>;

export async function rows<T>(sql: string, replacements: Replacements = {}) {
  return (await sequelize.query(sql, {
    replacements,
    type: QueryTypes.SELECT,
  })) as T[];
}

export async function run(sql: string, replacements: Replacements = {}) {
  await sequelize.query(sql, { replacements });
}

export const newId = () => randomUUID();

// Threads

export async function listThreads(userId: string, query?: string) {
  return rows<Thread>(
    `SELECT * FROM ask_basis_threads
     WHERE "userId" = :userId AND "archivedAt" IS NULL
       ${query ? `AND "title" ILIKE :like` : ""}
     ORDER BY "updatedAt" DESC LIMIT 200`,
    { userId, like: `%${query ?? ""}%` }
  );
}

export async function getThread(id: string, userId: string) {
  const [thread] = await rows<Thread>(
    `SELECT * FROM ask_basis_threads
     WHERE "id" = :id AND "userId" = :userId AND "archivedAt" IS NULL`,
    { id, userId }
  );
  return thread as Thread | undefined;
}

export async function createThread(input: {
  id: string;
  teamId: string;
  userId: string;
  title: string;
}) {
  await run(
    `INSERT INTO ask_basis_threads ("id", "teamId", "userId", "title")
     VALUES (:id, :teamId, :userId, :title)
     ON CONFLICT ("id") DO NOTHING`,
    input
  );
}

export async function updateThread(
  id: string,
  patch: Partial<Pick<Thread, "title" | "titleIsAutomatic" | "status">>
) {
  const sets = Object.keys(patch).map((key) => `"${key}" = :${key}`);
  await run(
    `UPDATE ask_basis_threads SET ${[...sets, `"updatedAt" = now()`].join(", ")}
     WHERE "id" = :id`,
    { id, ...patch }
  );
}

export async function archiveThread(id: string) {
  await run(
    `UPDATE ask_basis_threads SET "archivedAt" = now() WHERE "id" = :id`,
    { id }
  );
}

/** Chats left "running" by a restart can never finish; release them. */
export async function releaseStaleThreads() {
  await run(
    `UPDATE ask_basis_threads SET "status" = 'idle' WHERE "status" = 'running'`
  );
}

// Messages

export async function listMessages(threadId: string) {
  return rows<Message>(
    `SELECT * FROM ask_basis_messages WHERE "threadId" = :threadId ORDER BY "seq"`,
    { threadId }
  );
}

export async function addMessage(
  input: Pick<Message, "id" | "threadId" | "role" | "text"> &
    Partial<Pick<Message, "images" | "sources" | "steps" | "metadata">>
) {
  await run(
    `INSERT INTO ask_basis_messages
       ("id", "threadId", "seq", "role", "text", "images", "sources", "steps", "metadata")
     VALUES (:id, :threadId,
       (SELECT COALESCE(MAX("seq"), 0) + 1 FROM ask_basis_messages WHERE "threadId" = :threadId),
       :role, :text, :images::jsonb, :sources::jsonb, :steps::jsonb, :metadata::jsonb)`,
    {
      id: input.id,
      threadId: input.threadId,
      role: input.role,
      text: input.text,
      images: JSON.stringify(input.images ?? []),
      sources: JSON.stringify(input.sources ?? []),
      steps: JSON.stringify(input.steps ?? []),
      metadata: JSON.stringify(input.metadata ?? {}),
    }
  );
}

export async function deleteMessage(id: string) {
  await run(`DELETE FROM ask_basis_messages WHERE "id" = :id`, { id });
}

// Feedback

export async function setFeedback(input: {
  threadId: string;
  messageId: string;
  userId: string;
  rating: "up" | "down" | null;
  note?: string;
}) {
  if (!input.rating) {
    await run(
      `DELETE FROM ask_basis_feedback WHERE "messageId" = :messageId AND "userId" = :userId`,
      input
    );
    return;
  }
  await run(
    `INSERT INTO ask_basis_feedback ("id", "threadId", "messageId", "userId", "rating", "note")
     VALUES (:id, :threadId, :messageId, :userId, :rating, :note)
     ON CONFLICT ("messageId", "userId")
     DO UPDATE SET "rating" = EXCLUDED."rating", "note" = EXCLUDED."note"`,
    { id: newId(), note: null, ...input }
  );
}

export async function listFeedback(threadId: string, userId: string) {
  return rows<{ messageId: string; rating: "up" | "down" }>(
    `SELECT "messageId", "rating" FROM ask_basis_feedback
     WHERE "threadId" = :threadId AND "userId" = :userId`,
    { threadId, userId }
  );
}

// Turns (one row per question, for Insights)

export type TurnInput = {
  teamId: string;
  threadId: string;
  messageId: string;
  userId: string;
  userName: string;
  question: string;
  answerPreview: string;
  docs: { id: string; title: string; url: string }[];
  searches: { query: string; hits: number }[];
  webSearch: boolean;
  detailed: boolean;
  answeredFromWiki: boolean;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
};

export async function addTurn(input: TurnInput) {
  await run(
    `INSERT INTO ask_basis_turns
       ("id", "teamId", "threadId", "messageId", "userId", "userName", "question",
        "answerPreview", "docs", "searches", "webSearch", "detailed", "answeredFromWiki",
        "model", "inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens", "costUsd")
     VALUES (:id, :teamId, :threadId, :messageId, :userId, :userName, :question,
        :answerPreview, :docs::jsonb, :searches::jsonb, :webSearch, :detailed, :answeredFromWiki,
        :model, :inputTokens, :outputTokens, :cacheReadTokens, :cacheWriteTokens, :costUsd)`,
    {
      id: newId(),
      ...input,
      docs: JSON.stringify(input.docs),
      searches: JSON.stringify(input.searches),
    }
  );
}
