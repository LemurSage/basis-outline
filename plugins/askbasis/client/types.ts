export type Source = { url: string; title: string; kind: "wiki" | "web" };

export type Step = {
  kind: "search" | "read" | "browse" | "web";
  label: string;
  detail?: string;
};

export type Image = { mediaType: string; data: string };

export type Thread = {
  id: string;
  title: string;
  status: "idle" | "running";
  updatedAt: string;
};

export type Message = {
  id: string;
  role: "user" | "assistant";
  text: string;
  images: Image[];
  sources: Source[];
  steps: Step[];
  metadata: {
    detailed?: boolean;
    stopped?: boolean;
    error?: string;
    model?: string;
  };
  createdAt: string;
};

export type RunEvent =
  | { type: "start"; messageId: string }
  | { type: "step"; step: Step }
  | { type: "text"; delta: string }
  | { type: "reset" }
  | { type: "source"; source: Source }
  | { type: "title"; title: string }
  | { type: "done"; message: Message }
  | { type: "error"; error: string };

export type Config = {
  enabled: boolean;
  webSearch: boolean;
  insights: boolean;
};
