import "server-only";
import { OpenRouter } from "@openrouter/sdk";

// The key is read from OPENROUTER_API_KEY, which has no NEXT_PUBLIC_ prefix, so
// Next.js never ships it to the browser. The "server-only" import above makes the
// build fail if any client component imports this file. The key is read when the
// client is first requested, not at import time, so a missing key fails the one
// call that needs it instead of breaking the whole build. It is never logged.

let client: OpenRouter | undefined;

export function getOpenRouter(): OpenRouter {
  if (client) return client;
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "OPENROUTER_API_KEY is not set. Add it to .env.local (server-side only).",
    );
  }
  client = new OpenRouter({ apiKey });
  return client;
}
