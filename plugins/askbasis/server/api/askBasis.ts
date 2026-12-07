import { PassThrough } from "node:stream";
import Router from "@koa/router";
import env from "@server/env";
import {
  AuthorizationError,
  NotFoundError,
  ValidationError,
} from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import validate from "@server/middlewares/validate";
import type { User } from "@server/models";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import { isConfigured } from "../anthropic";
import pluginEnv from "../env";
import { importOnStartup } from "../importer";
import * as insights from "../insights";
import { handleMcp } from "../mcp";
import { getRun, startRun, type Run } from "../runner";
import * as store from "../store";
import * as T from "./schema";

const router = new Router();

void store.releaseStaleThreads().catch(() => undefined);
importOnStartup();

function requireInsights(user: User) {
  if (!insights.canSeeInsights(user)) {
    throw AuthorizationError();
  }
}

async function requireThread(id: string, user: User) {
  const thread = await store.getThread(id, user.id);
  if (!thread) {
    throw NotFoundError("Chat not found");
  }
  return thread;
}

/** Sends a run's events to the browser as they happen. */
function streamRun(ctx: Context, run: Run) {
  const stream = new PassThrough();
  ctx.status = 200;
  ctx.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  (ctx as unknown as { compress: boolean }).compress = false;
  ctx.body = stream;

  const unsubscribe = run.subscribe((event) => {
    stream.write(`data: ${JSON.stringify(event)}\n\n`);
    if (event.type === "done" || event.type === "error") {
      stream.end();
    }
  });
  // Leaving the page only stops the stream; the answer still finishes.
  ctx.req.on("close", unsubscribe);
}

router.post("askBasis.config", auth(), async (ctx: Context) => {
  const { user } = ctx.auth;
  ctx.body = {
    data: {
      enabled: isConfigured(),
      webSearch: pluginEnv.ASK_BASIS_WEB_SEARCH,
      insights: insights.canSeeInsights(user),
    },
  };
});

router.post(
  "askBasis.threads.list",
  auth(),
  validate(T.ThreadsListSchema),
  async (ctx: Context<T.ThreadsListReq>) => {
    const { user } = ctx.auth;
    ctx.body = {
      data: await store.listThreads(user.id, ctx.input.body.query),
    };
  }
);

router.post(
  "askBasis.threads.info",
  auth(),
  validate(T.ThreadSchema),
  async (ctx: Context<T.ThreadReq>) => {
    const { user } = ctx.auth;
    const thread = await requireThread(ctx.input.body.id, user);
    const [messages, feedback] = await Promise.all([
      store.listMessages(thread.id),
      store.listFeedback(thread.id, user.id),
    ]);
    const run = getRun(thread.id);
    ctx.body = {
      data: {
        thread,
        messages,
        feedback,
        running: !!run && !run.finished,
      },
    };
  }
);

router.post(
  "askBasis.threads.update",
  auth(),
  validate(T.ThreadUpdateSchema),
  async (ctx: Context<T.ThreadUpdateReq>) => {
    const { user } = ctx.auth;
    const thread = await requireThread(ctx.input.body.id, user);
    await store.updateThread(thread.id, {
      title: ctx.input.body.title,
      titleIsAutomatic: false,
    });
    ctx.body = { success: true };
  }
);

router.post(
  "askBasis.threads.delete",
  auth(),
  validate(T.ThreadSchema),
  async (ctx: Context<T.ThreadReq>) => {
    const { user } = ctx.auth;
    const thread = await requireThread(ctx.input.body.id, user);
    getRun(thread.id)?.stop();
    await store.archiveThread(thread.id);
    ctx.body = { success: true };
  }
);

router.post(
  "askBasis.chat",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth(),
  validate(T.ChatSchema),
  async (ctx: Context<T.ChatReq>) => {
    const { user } = ctx.auth;
    const { threadId, text, images, webSearch, detailed, regenerate } =
      ctx.input.body;
    if (!isConfigured()) {
      throw ValidationError("Ask Basis is not set up yet");
    }
    let run: Run;
    try {
      run = await startRun({
        user,
        threadId,
        question: regenerate
          ? undefined
          : { text: text?.trim() ?? "", images: images ?? [] },
        webSearch: !!webSearch,
        detailed: !!detailed,
      });
    } catch (err) {
      throw ValidationError((err as Error).message);
    }
    streamRun(ctx, run);
  }
);

router.post(
  "askBasis.resume",
  auth(),
  validate(T.ThreadIdSchema),
  async (ctx: Context<T.ThreadIdReq>) => {
    const { user } = ctx.auth;
    const thread = await requireThread(ctx.input.body.threadId, user);
    const run = getRun(thread.id);
    if (!run || run.finished) {
      ctx.body = { data: { running: false } };
      return;
    }
    streamRun(ctx, run);
  }
);

router.post(
  "askBasis.stop",
  auth(),
  validate(T.ThreadIdSchema),
  async (ctx: Context<T.ThreadIdReq>) => {
    const { user } = ctx.auth;
    const thread = await requireThread(ctx.input.body.threadId, user);
    getRun(thread.id)?.stop();
    ctx.body = { success: true };
  }
);

router.post(
  "askBasis.feedback",
  auth(),
  validate(T.FeedbackSchema),
  async (ctx: Context<T.FeedbackReq>) => {
    const { user } = ctx.auth;
    const { threadId, messageId, rating } = ctx.input.body;
    await requireThread(threadId, user);
    await store.setFeedback({ threadId, messageId, userId: user.id, rating });
    ctx.body = { success: true };
  }
);

// Insights: only for the people named in ASK_BASIS_INSIGHTS_EMAILS

router.post(
  "askBasis.insights",
  auth(),
  validate(T.InsightsSchema),
  async (ctx: Context<T.InsightsReq>) => {
    const { user } = ctx.auth;
    requireInsights(user);
    const [summary, questions, suggestions, connection] = await Promise.all([
      insights.getSummary(user.teamId, ctx.input.body.days),
      insights.listQuestions(user.teamId, ctx.input.body),
      insights.listSuggestions(user.teamId),
      insights.getConnection(user.teamId),
    ]);
    ctx.body = { data: { summary, questions, suggestions, connection } };
  }
);

router.post(
  "askBasis.insights.conversation",
  auth(),
  validate(T.ThreadIdSchema),
  async (ctx: Context<T.ThreadIdReq>) => {
    const { user } = ctx.auth;
    requireInsights(user);
    const conversation = await insights.getConversation(
      user.teamId,
      ctx.input.body.threadId
    );
    if (!conversation) {
      throw NotFoundError();
    }
    ctx.body = { data: conversation };
  }
);

router.post(
  "askBasis.insights.suggest",
  rateLimiter(RateLimiterStrategy.TenPerHour),
  auth(),
  validate(T.InsightsSchema),
  async (ctx: Context<T.InsightsReq>) => {
    const { user } = ctx.auth;
    requireInsights(user);
    ctx.body = {
      data: await insights.generateSuggestions(
        user.teamId,
        ctx.input.body.days
      ),
    };
  }
);

router.post(
  "askBasis.insights.suggestion",
  auth(),
  validate(T.SuggestionSchema),
  async (ctx: Context<T.SuggestionReq>) => {
    const { user } = ctx.auth;
    requireInsights(user);
    await insights.setSuggestionStatus(
      user.teamId,
      ctx.input.body.id,
      ctx.input.body.status
    );
    ctx.body = { success: true };
  }
);

router.post("askBasis.connection.create", auth(), async (ctx: Context) => {
  const { user } = ctx.auth;
  requireInsights(user);
  const token = await insights.createConnection(user);
  const base = (user.team?.url ?? env.URL).replace(/\/$/, "");
  // The only time the link is ever shown.
  ctx.body = { data: { url: `${base}/api/askBasis.mcp/${token}` } };
});

router.post("askBasis.connection.revoke", auth(), async (ctx: Context) => {
  const { user } = ctx.auth;
  requireInsights(user);
  await insights.revokeConnections(user.teamId);
  ctx.body = { success: true };
});

// The log connector Claude talks to. The secret in the path is the only
// credential, so no session is read.
router.post(
  "askBasis.mcp/:token",
  rateLimiter(RateLimiterStrategy.OneHundredPerMinute),
  async (ctx: Context) => {
    const teamId = await insights.teamForToken(String(ctx.params.token));
    if (!teamId) {
      ctx.status = 401;
      ctx.body = { error: "This link is no longer valid" };
      return;
    }
    const payload = ctx.request.body as Parameters<typeof handleMcp>[1];
    const response = await handleMcp(teamId, payload ?? {});
    if (response === undefined) {
      ctx.status = 202;
      ctx.body = "";
      return;
    }
    // Sent as a string so the API layer doesn't add its own envelope.
    ctx.type = "application/json";
    ctx.body = JSON.stringify(response);
  }
);

export default router;
