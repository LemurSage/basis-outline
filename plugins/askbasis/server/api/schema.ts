import { z } from "zod";
import { BaseSchema } from "@server/routes/api/schema";

const image = z.object({
  mediaType: z.enum(["image/jpeg", "image/png", "image/gif", "image/webp"]),
  data: z.string().max(2_000_000),
});

export const ThreadsListSchema = BaseSchema.extend({
  body: z.object({ query: z.string().max(100).optional() }),
});
export type ThreadsListReq = z.infer<typeof ThreadsListSchema>;

export const ThreadSchema = BaseSchema.extend({
  body: z.object({ id: z.uuid() }),
});
export type ThreadReq = z.infer<typeof ThreadSchema>;

export const ThreadUpdateSchema = BaseSchema.extend({
  body: z.object({ id: z.uuid(), title: z.string().trim().min(1).max(120) }),
});
export type ThreadUpdateReq = z.infer<typeof ThreadUpdateSchema>;

export const ChatSchema = BaseSchema.extend({
  body: z
    .object({
      threadId: z.uuid(),
      text: z.string().max(20_000).optional(),
      images: z.array(image).max(4).optional(),
      webSearch: z.boolean().optional(),
      /** Answer the last question again with the detailed model. */
      detailed: z.boolean().optional(),
      /** Answer the last question again instead of asking a new one. */
      regenerate: z.boolean().optional(),
    })
    .refine(
      (body) => body.regenerate || !!body.text?.trim() || !!body.images?.length,
      { error: "A question is required" }
    ),
});
export type ChatReq = z.infer<typeof ChatSchema>;

export const ThreadIdSchema = BaseSchema.extend({
  body: z.object({ threadId: z.uuid() }),
});
export type ThreadIdReq = z.infer<typeof ThreadIdSchema>;

export const FeedbackSchema = BaseSchema.extend({
  body: z.object({
    threadId: z.uuid(),
    messageId: z.uuid(),
    rating: z.enum(["up", "down"]).nullable(),
  }),
});
export type FeedbackReq = z.infer<typeof FeedbackSchema>;

export const InsightsSchema = BaseSchema.extend({
  body: z.object({
    days: z.number().int().min(1).max(365).optional(),
    userName: z.string().max(100).optional(),
    query: z.string().max(100).optional(),
    notFromWiki: z.boolean().optional(),
    offset: z.number().int().min(0).optional(),
  }),
});
export type InsightsReq = z.infer<typeof InsightsSchema>;

export const SuggestionSchema = BaseSchema.extend({
  body: z.object({ id: z.uuid(), status: z.enum(["done", "dismissed"]) }),
});
export type SuggestionReq = z.infer<typeof SuggestionSchema>;
