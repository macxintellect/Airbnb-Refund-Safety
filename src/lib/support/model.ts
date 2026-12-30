import 'server-only'
import { getOpenRouter } from '../openrouter/client.ts'
import { buildMessages, guardReply, FALLBACK_REPLY, type SupportInput } from './prompt.ts'

// Free models on OpenRouter. Override the first with OPENROUTER_MODEL in .env.local (the name is not secret).
// If it is rate-limited or down, OpenRouter tries the next one in the list.
export const SUPPORT_MODEL = process.env.OPENROUTER_MODEL?.trim() || 'google/gemma-4-31b-it:free'
const BACKUP_MODELS = ['nvidia/nemotron-3-ultra-550b-a55b:free', 'z-ai/glm-5.3:free']

/**
 * The only function that sends guest-related text to the model. Its input type accepts ScreenedText only,
 * so raw text cannot be passed in by mistake. Any dollar figure in the reply must match the refund check's
 * decision, or the reply is replaced. If the model call fails for any reason (rate limit, outage, bad key),
 * the guest gets the safe fallback reply and nothing is approved or promised.
 */
export async function askSupportModel(input: SupportInput): Promise<string> {
  try {
    const result = await getOpenRouter().chat.send({
      chatRequest: {
        models: [SUPPORT_MODEL, ...BACKUP_MODELS.filter((m) => m !== SUPPORT_MODEL)],
        messages: buildMessages(input),
        stream: false,
        temperature: 0.2,
        maxCompletionTokens: 400,
      },
    })
    const content = result.choices[0]?.message?.content
    if (typeof content !== 'string') return FALLBACK_REPLY
    return guardReply(content, input.decision)
  } catch (err) {
    // Log only the kind of failure. Never log the error object: it can carry request details.
    const status = (err as { statusCode?: number; status?: number })?.statusCode ?? (err as { status?: number })?.status
    console.error('support model call failed', status ?? 'unknown status')
    return FALLBACK_REPLY
  }
}
