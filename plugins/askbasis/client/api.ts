import { CSRF } from "@shared/constants";
import { client } from "~/utils/ApiClient";
import { getCSRFToken } from "~/utils/csrf";
import type { RunEvent } from "./types";

/** Calls an Ask Basis API method and returns its data. */
export async function post<T>(method: string, body: object = {}): Promise<T> {
  const response = await client.post(
    `/askBasis.${method}`,
    body as Record<string, never>
  );
  return response?.data as T;
}

/**
 * Starts (or rejoins) an answer and calls `onEvent` for each event as it
 * streams in. Resolves when the stream ends.
 */
export async function stream(
  method: "chat" | "resume",
  body: object,
  onEvent: (event: RunEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch(`/api/askBasis.${method}`, {
    method: "POST",
    credentials: "same-origin",
    signal,
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      [CSRF.headerName]: getCSRFToken(),
    },
    body: JSON.stringify(body),
  });

  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.includes("text/event-stream") || !response.body) {
    if (response.ok) {
      return; // Nothing is running.
    }
    const data = await response.json().catch(() => ({}));
    throw new Error(data.message || "Ask Basis is unavailable right now");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf("\n\n")) !== -1) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      if (line.startsWith("data:")) {
        onEvent(JSON.parse(line.slice(5)));
      }
    }
  }
}
