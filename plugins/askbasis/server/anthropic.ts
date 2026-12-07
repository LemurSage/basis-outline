import env from "./env";

/**
 * A small streaming client for the Claude Messages API. Using fetch directly
 * keeps the plugin free of extra dependencies, so the fork's lockfile stays
 * identical to upstream Outline.
 */

export type ContentBlock = Record<string, unknown> & { type: string };

export type ApiMessage = {
  role: "user" | "assistant";
  content: string | ContentBlock[];
};

export type ApiUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
};

export type ApiResult = {
  content: ContentBlock[];
  stopReason: string | null;
  usage: ApiUsage;
};

type Request = {
  model: string;
  system: string;
  messages: ApiMessage[];
  tools?: unknown[];
  maxTokens: number;
  signal?: AbortSignal;
  /** Called with each piece of answer text as it arrives. */
  onText?: (delta: string) => void;
  /** Called when a content block is complete. */
  onBlock?: (block: ContentBlock) => void;
};

export const emptyUsage = (): ApiUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearches: 0,
});

export function addUsage(total: ApiUsage, more: ApiUsage) {
  total.inputTokens += more.inputTokens;
  total.outputTokens += more.outputTokens;
  total.cacheReadTokens += more.cacheReadTokens;
  total.cacheWriteTokens += more.cacheWriteTokens;
  total.webSearches += more.webSearches;
}

export const isConfigured = () => !!env.ANTHROPIC_API_KEY;

export async function streamMessage(request: Request): Promise<ApiResult> {
  const tools = request.tools?.length ? [...request.tools] : undefined;
  if (tools) {
    // Cache everything up to and including the tool definitions.
    tools[tools.length - 1] = {
      ...(tools[tools.length - 1] as object),
      cache_control: { type: "ephemeral" },
    };
  }

  const response = await fetch(`${env.ASK_BASIS_API_URL}/v1/messages`, {
    method: "POST",
    signal: request.signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY ?? "",
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: request.model,
      max_tokens: request.maxTokens,
      stream: true,
      system: [
        {
          type: "text",
          text: request.system,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: request.messages,
      tools,
    }),
  });

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `Claude API error ${response.status}: ${detail.slice(0, 300)}`
    );
  }

  const blocks: (ContentBlock & { _json?: string })[] = [];
  const usage = emptyUsage();
  let stopReason: string | null = null;

  const readUsage = (u?: Record<string, unknown>) => {
    if (!u) {
      return;
    }
    const cacheRead = Number(u.cache_read_input_tokens ?? 0);
    const cacheWrite = Number(u.cache_creation_input_tokens ?? 0);
    if (u.input_tokens !== undefined) {
      // The API reports uncached input separately; we store the total.
      usage.inputTokens = Number(u.input_tokens) + cacheRead + cacheWrite;
      usage.cacheReadTokens = cacheRead;
      usage.cacheWriteTokens = cacheWrite;
    }
    if (u.output_tokens !== undefined) {
      usage.outputTokens = Number(u.output_tokens);
    }
    const serverTools = u.server_tool_use as
      | { web_search_requests?: number }
      | undefined;
    if (serverTools?.web_search_requests !== undefined) {
      usage.webSearches = Number(serverTools.web_search_requests);
    }
  };

  const handle = (event: Record<string, unknown>) => {
    switch (event.type) {
      case "message_start":
        readUsage(
          (event.message as { usage?: Record<string, unknown> })?.usage
        );
        break;
      case "content_block_start":
        blocks[event.index as number] = {
          ...(event.content_block as ContentBlock),
        };
        break;
      case "content_block_delta": {
        const block = blocks[event.index as number];
        const delta = event.delta as Record<string, string>;
        if (!block) {
          break;
        }
        if (delta.type === "text_delta") {
          block.text = `${(block.text as string) ?? ""}${delta.text}`;
          request.onText?.(delta.text);
        } else if (delta.type === "thinking_delta") {
          // Reasoning blocks must be sent back whole on the next step.
          block.thinking = `${(block.thinking as string) ?? ""}${delta.thinking}`;
        } else if (delta.type === "signature_delta") {
          block.signature = `${(block.signature as string) ?? ""}${delta.signature}`;
        } else if (delta.type === "input_json_delta") {
          block._json = `${block._json ?? ""}${delta.partial_json}`;
        }
        break;
      }
      case "content_block_stop": {
        const block = blocks[event.index as number];
        if (!block) {
          break;
        }
        if (block._json !== undefined) {
          try {
            block.input = JSON.parse(block._json || "{}");
          } catch {
            block.input = {};
          }
          delete block._json;
        }
        request.onBlock?.(block);
        break;
      }
      case "message_delta":
        stopReason =
          ((event.delta as Record<string, unknown>)?.stop_reason as string) ??
          stopReason;
        readUsage(event.usage as Record<string, unknown>);
        break;
      case "error":
        throw new Error(
          (event.error as { message?: string })?.message ?? "Claude API error"
        );
      default:
    }
  };

  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    let index: number;
    while ((index = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const data = raw
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("");
      if (data && data !== "[DONE]") {
        handle(JSON.parse(data));
      }
    }
  }

  return { content: blocks.filter(Boolean), stopReason, usage };
}

/** A short one-off completion, used to name chats and draft suggestions. */
export async function complete(input: {
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
}): Promise<{ text: string; usage: ApiUsage }> {
  const result = await streamMessage({
    model: input.model,
    system: input.system,
    messages: [{ role: "user", content: input.prompt }],
    maxTokens: input.maxTokens,
  });
  return {
    text: result.content
      .filter((block) => block.type === "text")
      .map((block) => block.text as string)
      .join("")
      .trim(),
    usage: result.usage,
  };
}
