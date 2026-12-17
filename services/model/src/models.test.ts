import assert from "node:assert/strict";
import { test } from "node:test";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type Anthropic from "@anthropic-ai/sdk";
import { ProviderError, type ReplyRequest } from "./api.ts";
import { type EffortOverride, models, replySettings } from "./models.ts";
import { claudeApiProvider } from "./providers/claude-api.ts";
import { claudeSubscriptionProvider, type QueryFn } from "./providers/claude-subscription.ts";

const live: ReplyRequest = {
  model: "claude-haiku-5-5",
  sessionId: "s1",
  stableLayers: ["You are an interviewer."],
  conversation: [],
  newWords: "Hello.",
};
const { sessionId: _, ...outside } = live;

test("a live reply asks for its row's thinking and effort, and the override replaces every row's effort", () => {
  for (const [model, row] of Object.entries(models)) {
    assert.deepEqual(replySettings({ ...live, model }), {
      thinkingOff: row.thinkingOff,
      effort: row.effort,
    });
    assert.equal(replySettings({ ...live, model }, "high").effort, "high", model);
    assert.equal(replySettings({ ...live, model }, "default").effort, row.ownEffort, model);
    // An ask outside any session asks for the model's own effort, override or not.
    assert.deepEqual(replySettings({ ...outside, model }, "high"), {
      thinkingOff: row.thinkingOff,
      effort: row.ownEffort,
    });
  }
});

test("an ask with a schema keeps the model's own effort and the row's thinking", () => {
  const schema = { type: "object" };
  for (const [model, row] of Object.entries(models)) {
    for (const r of [live, outside]) {
      assert.deepEqual(replySettings({ ...r, model, schema }, "high"), {
        thinkingOff: row.thinkingOff,
        effort: row.ownEffort,
      });
    }
  }
});

test("a live reply on a model with no row is refused as a bad request; an ask outside any session gets the model's defaults", () => {
  // A name every object has is no row either.
  for (const model of ["claude-unknown-1", "constructor"]) {
    assert.throws(
      () => replySettings({ ...live, model }),
      (err) =>
        err instanceof ProviderError &&
        err.kind === "bad_request" &&
        typeof err.detail?.reason === "string",
      model,
    );
    assert.deepEqual(replySettings({ ...outside, model }), {}, model);
  }
});

// What each provider sends for thinking and effort, side by side.
const own = "the model's own";

async function sentByApi(request: ReplyRequest, effort?: EffortOverride) {
  let sent: Anthropic.MessageStreamParams | undefined;
  const provider = claudeApiProvider({ apiKey: "sk-ant-test", effort }, (params) => {
    sent = params;
    const final = { model: params.model, stop_reason: "end_turn", usage: {} };
    return Object.assign((async function* () {})(), {
      finalMessage: async () => final as Anthropic.Message,
    });
  });
  for await (const _ of provider.reply(request, new AbortController().signal));
  const effortSent = sent?.output_config?.effort;
  return { thinking: sent?.thinking?.type ?? own, effort: effortSent ?? own };
}

async function sentBySubscription(request: ReplyRequest, effort?: EffortOverride) {
  let sent: Options | undefined;
  const result = { type: "result", subtype: "success", is_error: false, modelUsage: {} };
  const query: QueryFn = ({ prompt, options }) => {
    sent = options;
    const messages = (async function* () {
      for await (const _ of prompt) yield result as unknown as SDKMessage;
    })();
    return Object.assign(messages, { [Symbol.asyncDispose]: async () => {} });
  };
  const provider = claudeSubscriptionProvider(query, {}, { effort });
  for await (const _ of provider.reply(request, new AbortController().signal));
  await provider.close?.();
  const body = JSON.parse(sent?.env?.CLAUDE_CODE_EXTRA_BODY ?? "{}");
  return {
    thinking: sent?.thinking?.type ?? body.thinking?.type ?? own,
    effort: sent?.effort ?? own,
  };
}

test("both providers that reach Claude send each model's row the same way, the override included", async () => {
  for (const [model, row] of Object.entries(models)) {
    for (const override of [undefined, "high", "default"] as const) {
      const r = { ...live, model };
      const effort = override === "default" ? row.ownEffort : (override ?? row.effort);
      const expected = { thinking: row.thinkingOff ?? own, effort };
      assert.deepEqual(await sentByApi(r, override), expected, `${model} ${override}`);
      assert.deepEqual(await sentBySubscription(r, override), expected, `${model} ${override}`);
    }
  }
});
