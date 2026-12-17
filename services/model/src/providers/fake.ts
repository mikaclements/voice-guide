import { setTimeout as wait } from "node:timers/promises";
import type { Provider, ReplyRequest } from "../api.ts";

interface FakeSettings {
  reply: string;
  // Set, each reply takes the next of these in order, starting over after the last, so a recorded
  // conversation can be played back through voice; an ask with a schema still answers with reply.
  replies?: string[];
  firstTextMs: number;
  charsPerSecond: number;
}

// A free model for load tests: it behaves like a model in timing shape, not in content.
export function fakeProvider(
  settings: FakeSettings,
  sleep: (ms: number, signal: AbortSignal) => Promise<unknown> = (ms, signal) =>
    wait(ms, undefined, { signal }),
): Provider {
  let next = 0;
  return {
    name: "fake",
    async *reply(request, signal) {
      // Taken before the first wait, so replies keep their order even when one is cancelled.
      const text =
        settings.replies && !request.schema
          ? settings.replies[next++ % settings.replies.length]
          : settings.reply;
      await sleep(settings.firstTextMs, signal);
      // An answer to a schema that voice's check always takes: the reply as the summary, no data.
      const answer = request.schema && JSON.stringify({ summary: settings.reply, data: {} });
      for (const [i, word] of (answer ? [answer] : (text.match(/\S+\s*/g) ?? [])).entries()) {
        if (signal.aborted) return;
        if (i > 0) await sleep(Math.round((word.length * 1000) / settings.charsPerSecond), signal);
        yield { type: "text", text: word };
      }
      yield {
        type: "usage",
        usage: {
          inputTokens: estimateTokens(inputText(request)),
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: estimateTokens(text),
        },
      };
    },
  };
}

function inputText(r: ReplyRequest): string {
  return [...r.stableLayers, ...r.conversation.map((m) => m.text), r.newWords].join("");
}

// About four characters per token, the usual rule of thumb for English.
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
