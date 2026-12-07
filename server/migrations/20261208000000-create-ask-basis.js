"use strict";

/** Tables for the Ask Basis assistant (plugins/askbasis). */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const run = (sql) => queryInterface.sequelize.query(sql, { transaction });

      await run(`
        CREATE TABLE ask_basis_threads (
          "id" uuid PRIMARY KEY,
          "teamId" uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
          "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          "title" text NOT NULL DEFAULT 'New chat',
          "titleIsAutomatic" boolean NOT NULL DEFAULT true,
          "status" text NOT NULL DEFAULT 'idle',
          "archivedAt" timestamptz,
          "createdAt" timestamptz NOT NULL DEFAULT now(),
          "updatedAt" timestamptz NOT NULL DEFAULT now()
        )`);
      await run(
        `CREATE INDEX ask_basis_threads_user ON ask_basis_threads ("userId", "updatedAt" DESC)`
      );

      await run(`
        CREATE TABLE ask_basis_messages (
          "id" uuid PRIMARY KEY,
          "threadId" uuid NOT NULL REFERENCES ask_basis_threads(id) ON DELETE CASCADE,
          "seq" integer NOT NULL,
          "role" text NOT NULL,
          "text" text NOT NULL DEFAULT '',
          "images" jsonb NOT NULL DEFAULT '[]',
          "sources" jsonb NOT NULL DEFAULT '[]',
          "steps" jsonb NOT NULL DEFAULT '[]',
          "metadata" jsonb NOT NULL DEFAULT '{}',
          "createdAt" timestamptz NOT NULL DEFAULT now()
        )`);
      await run(
        `CREATE UNIQUE INDEX ask_basis_messages_thread_seq ON ask_basis_messages ("threadId", "seq")`
      );

      await run(`
        CREATE TABLE ask_basis_feedback (
          "id" uuid PRIMARY KEY,
          "threadId" uuid NOT NULL REFERENCES ask_basis_threads(id) ON DELETE CASCADE,
          "messageId" uuid NOT NULL,
          "userId" uuid NOT NULL,
          "rating" text NOT NULL,
          "note" text,
          "createdAt" timestamptz NOT NULL DEFAULT now()
        )`);
      await run(
        `CREATE UNIQUE INDEX ask_basis_feedback_message_user ON ask_basis_feedback ("messageId", "userId")`
      );

      await run(`
        CREATE TABLE ask_basis_turns (
          "id" uuid PRIMARY KEY,
          "teamId" uuid NOT NULL,
          "threadId" uuid REFERENCES ask_basis_threads(id) ON DELETE SET NULL,
          "messageId" uuid,
          "userId" uuid NOT NULL,
          "userName" text NOT NULL,
          "question" text NOT NULL,
          "answerPreview" text NOT NULL DEFAULT '',
          "docs" jsonb NOT NULL DEFAULT '[]',
          "searches" jsonb NOT NULL DEFAULT '[]',
          "webSearch" boolean NOT NULL DEFAULT false,
          "detailed" boolean NOT NULL DEFAULT false,
          "answeredFromWiki" boolean NOT NULL DEFAULT false,
          "model" text,
          "inputTokens" integer NOT NULL DEFAULT 0,
          "outputTokens" integer NOT NULL DEFAULT 0,
          "cacheReadTokens" integer NOT NULL DEFAULT 0,
          "cacheWriteTokens" integer NOT NULL DEFAULT 0,
          "costUsd" double precision NOT NULL DEFAULT 0,
          "createdAt" timestamptz NOT NULL DEFAULT now()
        )`);
      await run(
        `CREATE INDEX ask_basis_turns_team_created ON ask_basis_turns ("teamId", "createdAt" DESC)`
      );

      await run(`
        CREATE TABLE ask_basis_suggestions (
          "id" uuid PRIMARY KEY,
          "teamId" uuid NOT NULL,
          "kind" text NOT NULL,
          "title" text NOT NULL,
          "documentId" text,
          "documentTitle" text,
          "reason" text NOT NULL,
          "examples" jsonb NOT NULL DEFAULT '[]',
          "askedCount" integer NOT NULL DEFAULT 0,
          "status" text NOT NULL DEFAULT 'open',
          "createdAt" timestamptz NOT NULL DEFAULT now()
        )`);

      await run(`
        CREATE TABLE ask_basis_log_connections (
          "id" uuid PRIMARY KEY,
          "teamId" uuid NOT NULL,
          "createdById" uuid NOT NULL,
          "tokenHash" text NOT NULL UNIQUE,
          "createdAt" timestamptz NOT NULL DEFAULT now(),
          "lastUsedAt" timestamptz,
          "revokedAt" timestamptz
        )`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      for (const table of [
        "ask_basis_log_connections",
        "ask_basis_suggestions",
        "ask_basis_turns",
        "ask_basis_feedback",
        "ask_basis_messages",
        "ask_basis_threads",
      ]) {
        await queryInterface.sequelize.query(`DROP TABLE IF EXISTS ${table}`, {
          transaction,
        });
      }
    });
  },
};
