import { action, makeObservable, observable, runInAction } from "mobx";
import { v4 as uuidv4 } from "uuid";
import { post, stream } from "./api";
import type {
  Config,
  Image,
  Message,
  RunEvent,
  Source,
  Step,
  Thread,
} from "./types";

const OPEN_KEY = "askBasis.open";
const DRAFTS_KEY = "askBasis.drafts";

type Draft = { text: string; images: Image[]; webSearch: boolean };

/** One chat as shown in the sheet. */
export class Chat {
  @observable loaded = false;
  @observable messages: Message[] = [];
  @observable feedback: Record<string, "up" | "down"> = {};
  @observable running = false;
  /** The answer being written right now. */
  @observable streamText = "";
  @observable streamSteps: Step[] = [];
  @observable streamSources: Source[] = [];
  @observable error: string | undefined = undefined;

  constructor(public id: string) {
    makeObservable(this);
  }
}

class AskBasisStore {
  @observable open = false;
  @observable view: "chat" | "history" | "insights" = "chat";
  @observable config: Config | undefined = undefined;
  @observable threads: Thread[] = [];
  @observable threadsLoaded = false;
  @observable activeId: string = uuidv4();
  /** The new chat that hasn't been sent yet, so its draft isn't lost. */
  private blankId: string = this.activeId;
  @observable chats = new Map<string, Chat>();
  @observable drafts = new Map<string, Draft>();

  constructor() {
    makeObservable(this);
    this.chats.set(this.activeId, new Chat(this.activeId));
    try {
      this.open = localStorage.getItem(OPEN_KEY) === "1";
      const saved = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "{}");
      for (const [id, text] of Object.entries(saved)) {
        this.drafts.set(id, {
          text: String(text),
          images: [],
          webSearch: false,
        });
      }
    } catch {
      // Storage can be unavailable; the sheet simply starts closed.
    }
  }

  get chat(): Chat {
    return this.chats.get(this.activeId) as Chat;
  }

  @action
  chatFor(id: string): Chat {
    let chat = this.chats.get(id);
    if (!chat) {
      chat = new Chat(id);
      this.chats.set(id, chat);
    }
    return this.chats.get(id) as Chat;
  }

  get draft(): Draft {
    return (
      this.drafts.get(this.activeId) ?? {
        text: "",
        images: [],
        webSearch: false,
      }
    );
  }

  @action
  setDraft(patch: Partial<Draft>) {
    this.drafts.set(this.activeId, { ...this.draft, ...patch });
    try {
      const texts: Record<string, string> = {};
      for (const [id, draft] of this.drafts) {
        if (draft.text) {
          texts[id] = draft.text;
        }
      }
      localStorage.setItem(DRAFTS_KEY, JSON.stringify(texts));
    } catch {
      // Drafts then last only until the page reloads.
    }
  }

  @action
  setOpen(open: boolean) {
    this.open = open;
    try {
      localStorage.setItem(OPEN_KEY, open ? "1" : "0");
    } catch {
      // Ignore.
    }
    if (open) {
      this.view = "chat";
      void this.load();
    }
  }

  toggle = () => this.setOpen(!this.open);

  @action
  setView(view: AskBasisStore["view"]) {
    this.view = view;
    if (view === "history") {
      void this.loadThreads();
    }
  }

  /** Loads the settings and chat list the first time the sheet opens. */
  async load() {
    if (!this.config) {
      const config = await post<Config>("config");
      runInAction(() => (this.config = config));
    }
    await this.loadThreads();
    // Pick answers back up if a chat was still running when the page loaded.
    for (const thread of this.threads) {
      if (thread.status === "running") {
        void this.resume(thread.id);
      }
    }
  }

  async loadThreads(query?: string) {
    const threads = await post<Thread[]>("threads.list", { query });
    runInAction(() => {
      this.threads = threads;
      this.threadsLoaded = true;
    });
  }

  @action
  newChat() {
    const blank = this.chats.get(this.blankId);
    if (blank && !blank.messages.length && !blank.running) {
      // Go back to the chat that was started but not sent.
      this.activeId = blank.id;
    } else {
      const id = uuidv4();
      this.chats.set(id, new Chat(id));
      this.blankId = id;
      this.activeId = id;
    }
    this.chat.loaded = true;
    this.view = "chat";
  }

  @action
  async openThread(id: string) {
    const chat = this.chatFor(id);
    this.activeId = id;
    this.view = "chat";
    if (chat.loaded) {
      return;
    }
    const data = await post<{
      messages: Message[];
      feedback: { messageId: string; rating: "up" | "down" }[];
      running: boolean;
    }>("threads.info", { id });
    runInAction(() => {
      chat.messages = data.messages;
      chat.feedback = Object.fromEntries(
        data.feedback.map((f) => [f.messageId, f.rating])
      );
      chat.loaded = true;
    });
    if (data.running) {
      void this.resume(id);
    }
  }

  /** Sends the draft of the active chat. Other chats keep running. */
  async send() {
    const chat = this.chat;
    const { text, images, webSearch } = this.draft;
    if (chat.running || (!text.trim() && !images.length)) {
      return;
    }
    runInAction(() => {
      chat.loaded = true;
      chat.messages.push({
        id: uuidv4(),
        role: "user",
        text: text.trim(),
        images,
        sources: [],
        steps: [],
        metadata: {},
        createdAt: new Date().toISOString(),
      });
      this.setDraft({ text: "", images: [] });
      if (!this.threads.some((t) => t.id === chat.id)) {
        this.threads.unshift({
          id: chat.id,
          title: text.trim().slice(0, 60) || "New chat",
          status: "running",
          updatedAt: new Date().toISOString(),
        });
      }
    });
    await this.follow(chat, "chat", {
      threadId: chat.id,
      text,
      images,
      webSearch,
    });
  }

  /** Answers the last question again with the detailed model. */
  async regenerateDetailed() {
    const chat = this.chat;
    if (chat.running) {
      return;
    }
    runInAction(() => {
      const last = chat.messages[chat.messages.length - 1];
      if (last?.role === "assistant") {
        chat.messages.pop();
      }
    });
    await this.follow(chat, "chat", {
      threadId: chat.id,
      regenerate: true,
      detailed: true,
      webSearch: this.draft.webSearch,
    });
  }

  async resume(id: string) {
    const chat = this.chatFor(id);
    if (!chat.running) {
      await this.follow(chat, "resume", { threadId: id });
    }
  }

  private async follow(chat: Chat, method: "chat" | "resume", body: object) {
    runInAction(() => {
      chat.running = true;
      chat.error = undefined;
      chat.streamText = "";
      chat.streamSteps = [];
      chat.streamSources = [];
    });
    this.markThread(chat.id, "running");
    try {
      await stream(method, body, (event) => this.onEvent(chat, event));
    } catch (err) {
      runInAction(() => (chat.error = (err as Error).message));
    }
    runInAction(() => (chat.running = false));
    this.markThread(chat.id, "idle");
    void this.loadThreads();
    // The chat's name is written just after the answer finishes.
    setTimeout(() => void this.loadThreads(), 4000);
  }

  @action
  private onEvent(chat: Chat, event: RunEvent) {
    switch (event.type) {
      case "text":
        chat.streamText += event.delta;
        break;
      case "reset":
        chat.streamText = "";
        break;
      case "step":
        chat.streamSteps.push(event.step);
        break;
      case "source":
        chat.streamSources.push(event.source);
        break;
      case "done":
        if (!chat.messages.some((m) => m.id === event.message.id)) {
          chat.messages.push(event.message);
        }
        chat.streamText = "";
        chat.streamSteps = [];
        chat.streamSources = [];
        break;
      case "error":
        chat.error = event.error;
        break;
      default:
    }
  }

  @action
  private markThread(id: string, status: Thread["status"]) {
    const thread = this.threads.find((t) => t.id === id);
    if (thread) {
      thread.status = status;
    }
  }

  async stop() {
    await post("stop", { threadId: this.activeId });
  }

  async rename(id: string, title: string) {
    await post("threads.update", { id, title });
    await this.loadThreads();
  }

  async remove(id: string) {
    await post("threads.delete", { id });
    runInAction(() => {
      this.chats.delete(id);
      this.drafts.delete(id);
      this.threads = this.threads.filter((t) => t.id !== id);
      if (this.activeId === id) {
        const next = uuidv4();
        this.chats.set(next, new Chat(next));
        this.activeId = next;
      }
    });
  }

  async rate(messageId: string, rating: "up" | "down") {
    const chat = this.chat;
    const next = chat.feedback[messageId] === rating ? null : rating;
    runInAction(() => {
      if (next) {
        chat.feedback[messageId] = next;
      } else {
        delete chat.feedback[messageId];
      }
    });
    await post("feedback", { threadId: chat.id, messageId, rating: next });
  }
}

export const askBasis = new AskBasisStore();
