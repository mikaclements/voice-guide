# What the first model measurements found, and the settings they point to

Measured on an Apple M3 Pro, through the subscription route unless a line says the API. Most runs used a large agent (about 109,000 tokens of documents) and a long real conversation kept outside the repository (4 sessions, 95 turns, 36,656 characters), with 10 questions on details from its first half, fixed before any run.

These were one-off runs: one conversation per setup, and in most of them the prompt was rebuilt outside voice. A difference under about a second can be noise. Each finding below is a lead that the model tests ([D46](../reference/architecture.md#d46), [D47](../reference/architecture.md#d47)) confirm or overturn with repeated conversations through voice itself.

## Settings the measurements changed

| Setting | Before | After | Measured |
|---|---|---|---|
| A continued conversation's opening cue ([D43](../reference/architecture.md#d43)) | "the user has just joined" | the user came back | openings that picked the conversation up: 1 of 8, then 8 of 8 (Haiku, API) |
| How Sonnet 5.5's thinking is turned off on the subscription route ([D48](../reference/architecture.md#d48)) | thinking "disabled", which Claude Code turns into thinking | Claude Code's own thinking off, "between tools" in the request body | first text 1.5 to 3.6 s, then 0.9 to 1.0 s |
| Where each model's settings live ([D48](../reference/architecture.md#d48)) | a rule set per route | one list both routes read | the routes had disagreed: Sonnet thought on one and not the other |
| Opus 5.5 for live replies ([D48](../reference/architecture.md#d48)) | refused on the API | allowed at the least effort, with room for its thinking | first text 2.6 to 3.7 s on the large agent, so it can be compared |

## Settings the measurements point to

| Setting | Today | Pointed to | Measured |
|---|---|---|---|
| Carried turns on a continue (`VOICE_CARRIED_MAX_CHARS`) | newest 20,000 characters | 250,000 characters | early details recalled: 1 to 2 of 10, then 9 to 10 of 10 |
| Effort of a live reply | `low` | each model's own or `low`, whichever the speed grid favours | not yet measured |
| A summary's length | about 150 words, cut at 2,000 characters | about 500 words, with the cap raised | recall from notes: Opus 2 to 7 of 10, Sonnet 2 to 5, Haiku 2 to 1 |
| Prompt size per model | one limit for all | a lower limit for Haiku than for Sonnet and Opus | Haiku lost an early detail from about 500,000 tokens; the others kept it to 900,000 |
| A model per job | the agent's model answers and writes its notes | a fast model answers, a stronger one writes the notes | Haiku's own notes didn't help it recall |
| The cache after a pause | 5 minutes | a longer cache, or warming it before the user speaks | a reply after a pause over 5 minutes reads the whole prompt fresh: up to 4.9 s at 500,000 tokens on Haiku |

## Memory of a continued conversation

Early details recalled correctly or in part, of 10, one conversation each:

| Setup | Opus 5.5 | Sonnet 5.5 | Haiku 5.5 |
|---|---|---|---|
| Continue, newest 20,000 characters (before) | 2, with 3 wrong | 2, with 5 wrong | 1, with 1 wrong |
| Continue, whole conversation (after) | 10 | 10 | 9 |
| New chat with a 150-word note | 2 | 2, with 1 wrong | 2 |
| New chat with a 500-word note | 7 | 5 | 1 |
| New chat with the whole conversation | 10 | 10 | 8 |

```
Continue: early details recalled, of 10
Opus    before |##          2
        after  |##########  10
Sonnet  before |##          2
        after  |##########  10
Haiku   before |#           1
        after  |#########   9
```

With the start cut off, the models didn't say they had forgotten: they answered wrongly and with confidence, crediting later remarks to the first session and denying things that had been said. No ordinary reply brought old details in unasked. The notes overran their word limits (Opus 673 words for 500, Sonnet 534), and voice cuts a summary at 2,000 characters, so longer notes need the cap raised.

## Speed by prompt size

The large agent's prompt with carried turns added to reach each size, one conversation per model and size: the first reply, read fresh, then the median of three later replies read from cache.

| Prompt tokens | Haiku 5.5 first / later | Sonnet 5.5 first / later | Opus 5.5 first / later |
|---|---|---|---|
| about 115,000 | 1.8 / 0.9 s | 2.4 / 2.7 s | 4.0 / 1.5 s |
| about 250,000 to 285,000 | 3.3 / 0.9 s | 5.0 / 1.0 s | 4.4 / 1.7 s |
| about 500,000 | 4.9 / 1.0 s | 7.2 / 1.4 s | 3.0 / 1.6 s |
| about 900,000 | 14.2 / 1.2 s | 9.1 / 1.2 s | 5.6 / 2.8 s |

```
Haiku 5.5, first reply read fresh, seconds
 115k |####             1.8
 285k |#######          3.3
 500k |##########       4.9
 900k |#############################  14.2
```

Later replies stay within 0.3 s of the smallest size up to about 500,000 tokens on every model, so a longer carry costs little once a conversation is under way. The first reply grows with the prompt on Haiku and Sonnet: that is the opening, and any reply after a pause long enough for the cache to lapse. Sonnet's times jumped from 0.9 to 3.8 s between similar replies, with 31 to 336 output tokens: it was thinking although asked not to (below).

## Speed by model and route

| Measurement | Haiku 5.5 | Sonnet 5.5 | Opus 5.5 |
|---|---|---|---|
| First text, large agent, subscription: opening / later median | 2.3 / 1.9 s | 4.1 / 2.6 s | 3.7 / 2.6 s |
| Later replies, large agent, API / subscription | 0.8 / 0.8 s | 1.2 to 1.5 / 1.9 to 2.8 s | not measured on the API |
| First reply at about 250,000 tokens, API / subscription | 1.7 / 3.3 s | not measured | not measured |

The API is about as fast as the subscription for Haiku once cached and 1 to 1.5 s faster on a first reply; for Sonnet it was faster on every reply, partly because of the thinking below.

## Sonnet 5.5's thinking on the subscription

Two replies per setting, each asking for a quick calculation:

| Setting sent through Claude Code | Thought before answering | Output tokens | First text |
|---|---|---|---|
| thinking "disabled" (before) | yes | 117, 230 | 1.5, 3.6 s |
| effort `low`, no thinking setting | yes | 117, 239 | 1.2, 2.3 s |
| "between tools" in the request body alone | refused by the API | - | - |
| Claude Code's thinking off, "between tools" in the request body (after) | no | 56, 85 | 1.0, 0.9 s |

A summary on Sonnet with the after setting, plain and with a schema, also answered without thinking (42 and 89 output tokens).

## Cost on the API

| | Haiku 5.5 | Sonnet 5.5 |
|---|---|---|
| A later reply, large agent, read from cache | about $0.006 | about $0.012 |
| A 30-reply conversation | about $0.24 | about $0.62 |
| The first reply after a pause over 5 minutes, which writes the cache again | about $0.07 | about $0.27 |

Nearly all of a reply's cost is the agent's documents read from cache. Haiku's price per token rises fivefold past 100,000 tokens of prompt, which the large agent passes.

## Other findings

- Speech to text heard a company name as a similar-sounding word; a larger speech-to-text model is to be compared.
- An earlier comparison on the mock interviewer, before the subscription route kept one process per session, gave first text medians of 7.5 s on Sonnet and 0.9 s on Haiku; keeping the process brought Sonnet's to 1.6 s, and the API to 0.7 s.

## What the model tests still have to settle

- Whether each difference above holds over repeated conversations, with the count each model needs (D46).
- Each model's live effort: its own against `low`, for speed and for memory.
- The prompt size past which each model slows or forgets, for its row in the model service's list (D48).
- Memory on conversations that really happened, with questions of every difficulty and a check that the model didn't know the answer already (D47).
