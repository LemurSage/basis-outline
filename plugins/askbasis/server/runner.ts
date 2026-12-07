import type { User } from "@server/models";
import Logger from "@server/logging/Logger";
import {
  addUsage,
  complete,
  emptyUsage,
  streamMessage,
  type ApiMessage,
  type ContentBlock,
} from "./anthropic";
import { estimateCostUsd } from "./cost";
import env from "./env";
import { quickTitle, systemPrompt } from "./prompt";
import * as store from "./store";
import type { Image, Message, Source, Step } from "./store";
import { runWikiTool, wikiTools } from "./wiki";

/**
 * Answers one question. A run keeps going on the server after the browser
 * tab closes, and a reopened sheet can pick the stream back up, so each run
 * buffers its events for late subscribers.
 */

export type RunEvent =
  | { type: "start"; messageId: string }
  | { type: "step"; step: Step }
  | { type: "text"; delta: string }
  | { type: "reset" }
  | { type: "source"; source: Source }
  | { type: "title"; title: string }
  | { type: "done"; message: Message }
  | { type: "error"; error: string };

const MAX_STEPS = 8;
const MAX_TOKENS = 4096;
/** Images are only re-sent for the most recent questions, to limit cost. */
const IMAGE_TURNS = 2;

export class Run {
  events: RunEvent[] = [];
  finished = false;
  private listeners = new Set<(event: RunEvent) => void>();
  private abort = new AbortController();

  constructor(public threadId: string) {}

  get signal() {
    return this.abort.signal;
  }

  emit(event: RunEvent) {
    this.events.push(event);
    for (const listener of this.listeners) {
      listener(event);
    }
    if (event.type === "done" || event.type === "error") {
      this.finished = true;
      this.listeners.clear();
    }
  }

  /** Replays what has happened so far, then follows live. */
  subscribe(listener: (event: RunEvent) => void) {
    for (const event of this.events) {
      listener(event);
    }
    if (!this.finished) {
      this.listeners.add(listener);
    }
    return () => this.listeners.delete(listener);
  }

  stop() {
    this.abort.abort();
  }
}

const runs = new Map<string, Run>();

export const getRun = (threadId: string) => runs.get(threadId);

export type StartInput = {
  user: User;
  threadId: string;
  /** The new question, or undefined to answer the last question again. */
  question?: { text: string; images: Image[] };
  webSearch: boolean;
  detailed: boolean;
};

export async function startRun(input: StartInput): Promise<Run> {
  const { user, threadId } = input;
  const existing = runs.get(threadId);
  if (existing && !existing.finished) {
    throw new Error("This chat is still answering the last question");
  }

  let thread = await store.getThread(threadId, user.id);
  if (!thread) {
    await store.createThread({
      id: threadId,
      teamId: user.teamId,
      userId: user.id,
      title: quickTitle(input.question?.text ?? ""),
    });
    thread = await store.getThread(threadId, user.id);
  }
  if (!thread) {
    throw new Error("Chat not found");
  }

  let history = await store.listMessages(threadId);
  if (input.question) {
    await store.addMessage({
      id: store.newId(),
      threadId,
      role: "user",
      text: input.question.text,
      images: input.question.images,
    });
  } else {
    // Answering again: replace the last answer.
    const last = history[history.length - 1];
    if (last?.role === "assistant") {
      await store.deleteMessage(last.id);
    }
  }
  history = await store.listMessages(threadId);
  const question = [...history].reverse().find((m) => m.role === "user");
  if (!question) {
    throw new Error("There is no question to answer");
  }

  const run = new Run(threadId);
  runs.set(threadId, run);
  await store.updateThread(threadId, { status: "running" });

  void answer(run, input, history, question, thread.titleIsAutomatic).finally(
    () => {
      // Keep the finished run briefly so a reconnecting sheet gets the end.
      setTimeout(() => {
        if (runs.get(threadId) === run) {
          runs.delete(threadId);
        }
      }, 60_000);
    }
  );
  return run;
}

function toApiMessages(history: Message[]): ApiMessage[] {
  const userTurns = history.filter((m) => m.role === "user");
  const withImages = new Set(userTurns.slice(-IMAGE_TURNS).map((m) => m.id));
  return history
    .filter((m) => m.text.trim() || m.images.length)
    .map((m) => {
      if (m.role === "user" && m.images.length && withImages.has(m.id)) {
        return {
          role: "user" as const,
          content: [
            ...m.images.map((image) => ({
              type: "image",
              source: {
                type: "base64",
                media_type: image.mediaType,
                data: image.data,
              },
            })),
            { type: "text", text: m.text || "(see image)" },
          ],
        };
      }
      return { role: m.role, content: m.text || "(image)" };
    });
}

async function answer(
  run: Run,
  input: StartInput,
  history: Message[],
  question: Message,
  nameThread: boolean
) {
  const { user, threadId } = input;
  const model = input.detailed
    ? env.ASK_BASIS_DETAILED_MODEL
    : env.ASK_BASIS_MODEL;
  const webSearch = input.webSearch && env.ASK_BASIS_WEB_SEARCH;
  const messageId = store.newId();
  const usage = emptyUsage();
  const sources: Source[] = [];
  const steps: Step[] = [];
  const docs: { id: string; title: string; url: string }[] = [];
  const searches: { query: string; hits: number }[] = [];
  let text = "";
  let failure: string | undefined;

  const addSource = (source: Source) => {
    if (!sources.some((s) => s.url === source.url)) {
      sources.push(source);
      run.emit({ type: "source", source });
    }
  };
  const addStep = (step: Step) => {
    steps.push(step);
    run.emit({ type: "step", step });
  };

  run.emit({ type: "start", messageId });

  const tools: unknown[] = [...wikiTools];
  if (webSearch) {
    tools.unshift({
      type: "web_search_20250305",
      name: "web_search",
      max_uses: 5,
    });
  }
  const system = systemPrompt({
    teamName: user.team?.name ?? "FlyBasis",
    userName: user.name,
    webSearch,
    detailed: input.detailed,
  });
  const messages = toApiMessages(history);

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const result = await streamMessage({
        model,
        system,
        messages,
        tools,
        maxTokens: MAX_TOKENS,
        signal: run.signal,
        onText: (delta) => {
          text += delta;
          run.emit({ type: "text", delta });
        },
        onBlock: (block) => {
          if (block.type === "server_tool_use" && block.name === "web_search") {
            const query = String(
              (block.input as { query?: string })?.query ?? ""
            );
            addStep({ kind: "web", label: "Searching the web", detail: query });
          }
          if (
            block.type === "web_search_tool_result" &&
            Array.isArray(block.content)
          ) {
            for (const item of block.content as Record<string, string>[]) {
              if (item.type === "web_search_result" && item.url) {
                addSource({
                  url: item.url,
                  title: item.title || item.url,
                  kind: "web",
                });
              }
            }
          }
        },
      });
      addUsage(usage, result.usage);

      const calls = result.content.filter((b) => b.type === "tool_use");
      if (result.stopReason === "pause_turn") {
        messages.push({ role: "assistant", content: result.content });
        continue;
      }
      if (result.stopReason !== "tool_use" || !calls.length) {
        break;
      }

      // Anything written before a lookup is thinking aloud, not the answer.
      if (text) {
        text = "";
        run.emit({ type: "reset" });
      }

      const toolResults: ContentBlock[] = [];
      for (const call of calls) {
        const args = (call.input ?? {}) as Record<string, unknown>;
        const name = String(call.name);
        if (name === "wiki_search") {
          addStep({
            kind: "search",
            label: "Searching the wiki",
            detail: String(args.query ?? ""),
          });
        } else if (name === "wiki_browse") {
          addStep({ kind: "browse", label: "Browsing the wiki" });
        }
        const output = await runWikiTool(
          {
            user,
            onSearch: (search) => searches.push(search),
            onSource: (doc) => {
              if (!docs.some((d) => d.id === doc.id)) {
                docs.push(doc);
              }
              addStep({ kind: "read", label: "Reading", detail: doc.title });
              addSource({ url: doc.url, title: doc.title, kind: "wiki" });
            },
          },
          name,
          args
        );
        toolResults.push({
          type: "tool_result",
          tool_use_id: call.id,
          content: JSON.stringify(output),
        });
      }
      messages.push({ role: "assistant", content: result.content });
      messages.push({ role: "user", content: toolResults });
    }
  } catch (err) {
    if (!run.signal.aborted) {
      // The reason goes in the message itself so it shows in plain log views.
      Logger.error(
        `Ask Basis could not answer (${model}): ${String((err as Error)?.message ?? err).slice(0, 500)}`,
        err as Error
      );
      failure =
        "Ask Basis couldn't finish this answer. Please try again in a moment.";
    }
  }

  const stopped = run.signal.aborted;
  const message: Message = {
    id: messageId,
    threadId,
    seq: 0,
    role: "assistant",
    text: text.trim(),
    images: [],
    sources,
    steps,
    metadata: {
      model,
      ...(input.detailed ? { detailed: true } : {}),
      ...(stopped ? { stopped: true } : {}),
      ...(failure ? { error: failure } : {}),
    },
    createdAt: new Date().toISOString(),
  };

  try {
    await store.addMessage(message);
    await store.updateThread(threadId, { status: "idle" });
    await store.addTurn({
      teamId: user.teamId,
      threadId,
      messageId,
      userId: user.id,
      userName: user.name,
      question: question.text.slice(0, 4000),
      answerPreview: message.text.slice(0, 600),
      docs,
      searches,
      webSearch,
      detailed: input.detailed,
      answeredFromWiki: docs.length > 0,
      model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheReadTokens: usage.cacheReadTokens,
      cacheWriteTokens: usage.cacheWriteTokens,
      costUsd: estimateCostUsd(model, usage),
    });
  } catch (err) {
    Logger.error("Ask Basis could not save an answer", err as Error);
  }

  if (failure && !message.text) {
    run.emit({ type: "error", error: failure });
  } else {
    run.emit({ type: "done", message });
  }

  // Name the chat after its first exchange.
  const firstExchange = history.filter((m) => m.role === "user").length === 1;
  if (nameThread && firstExchange && message.text && !stopped) {
    try {
      const { text: title } = await complete({
        model: env.ASK_BASIS_TITLE_MODEL,
        system:
          "Write a title of at most six words for this chat. Reply with the title only, no quotes or full stop.",
        prompt: question.text.slice(0, 1000),
        maxTokens: 20,
      });
      const clean = title.replace(/^["']|["'.]$/g, "").slice(0, 80);
      if (clean) {
        await store.updateThread(threadId, { title: clean });
        run.events.push({ type: "title", title: clean });
      }
    } catch {
      // The quick title from the question stays.
    }
  }
}
