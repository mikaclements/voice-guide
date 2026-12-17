import { ProviderError, type ReplyRequest } from "./api.ts";

// Thinking turned off, as Haiku 5.5 and Sonnet 5.5 take it, is refused above "high", so no effort
// this service sends goes past it.
export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

// What MODEL_EFFORT takes: an effort, or "default" for each model's own.
export const EFFORT_OVERRIDES = [...EFFORTS, "default"] as const;
export type EffortOverride = (typeof EFFORT_OVERRIDES)[number];

export const isEffortOverride = (value: string): value is EffortOverride =>
  (EFFORT_OVERRIDES as readonly string[]).includes(value);

// What a live reply asks of one model. Thinking before the first word adds seconds to every spoken
// reply, and models take different settings and act differently on the same one, so each has a row
// that both providers reaching Claude read.
interface ModelRow {
  // How the model's thinking is turned off: Haiku 5.5 takes "disabled"; Sonnet 5.5 refuses that and
  // answers without thinking under "between_tools", since a reply calls no tools. Left out where it
  // can't be turned off, as on Opus 5.5, where the least effort is the only way to keep it short.
  thinkingOff?: "disabled" | "between_tools";
  effort: Effort;
  // The model's own effort on the API, named rather than left out: Claude Code's own default may
  // be higher, which thinking turned off refuses.
  ownEffort: Effort;
  // The prompt size in tokens past which the model slows or forgets, for limits per agent later;
  // nothing reads it yet, and it is unknown until the performance test measures it.
  slowsPastTokens?: number;
}

// Every row starts at the least effort: a spoken reply is short and plain, and the least effort
// reaches its first word soonest. The performance test measures each model's own effort against it.
export const models: Record<string, ModelRow> = {
  "claude-haiku-5-5": { thinkingOff: "disabled", effort: "low", ownEffort: "medium" },
  "claude-sonnet-5-5": { thinkingOff: "between_tools", effort: "low", ownEffort: "high" },
  "claude-opus-5-5": { effort: "low", ownEffort: "medium" },
};

export type ReplySettings = Partial<Pick<ModelRow, "thinkingOff" | "effort">>;

// What a reply asks of its model. A live reply on a model with no row is refused rather than sent
// with a guessed setting that could leave it thinking before every word. An ask outside any
// session, such as a summary, and an ask with a schema are waited on by nobody, so each turns
// thinking off where the row can and asks for the model's own effort; a model with no row keeps
// all its defaults there. The override, set for the performance test, replaces the row's effort on live
// replies, "default" with the model's own.
export function replySettings(
  request: ReplyRequest,
  effortOverride?: EffortOverride,
): ReplySettings {
  const live = request.sessionId !== undefined;
  const row = Object.hasOwn(models, request.model) ? models[request.model] : undefined;
  if (!row) {
    if (!live) return {};
    throw new ProviderError("bad_request", "no settings for this model", {
      reason: `no row for this model; known: ${Object.keys(models).join(", ")}`,
    });
  }
  if (!live || request.schema) return { thinkingOff: row.thinkingOff, effort: row.ownEffort };
  const effort = effortOverride === "default" ? row.ownEffort : (effortOverride ?? row.effort);
  return { thinkingOff: row.thinkingOff, effort };
}
