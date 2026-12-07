/**
 * Claude API list prices in USD per million tokens (platform.claude.com
 * pricing, Nov 2026). Used only to estimate spend on the Insights page;
 * Anthropic's console remains the source of truth for the bill.
 */
type Price = {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
};

const PRICES: [RegExp, Price][] = [
  [/sonnet-5-5/, { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 }],
  [
    /haiku-5-5/,
    { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  ],
  [/opus-5-5/, { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }],
];
const WEB_SEARCH_USD = 0.01;

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
};

export function estimateCostUsd(model: string, u: Usage): number {
  const p = PRICES.find(([re]) => re.test(model))?.[1];
  if (!p) {
    return 0;
  }
  const uncachedInput = Math.max(
    0,
    u.inputTokens - u.cacheReadTokens - u.cacheWriteTokens
  );
  const usd =
    (uncachedInput * p.input +
      u.cacheWriteTokens * p.cacheWrite +
      u.cacheReadTokens * p.cacheRead +
      u.outputTokens * p.output) /
      1_000_000 +
    u.webSearches * WEB_SEARCH_USD;
  return Math.round(usd * 1_000_000) / 1_000_000;
}
