---
name: measure
description: Measure voice-guide against the real model and services (model, text-to-speech, speech-to-text, spoken turns, summaries). Use when a change is meant to make something faster, to reproduce a speed number in the docs, or to check a real vendor by hand.
---

These scripts measure what unit tests can't: the real model, Kokoro and Moonshine. Run them from the repository root, after `npm ci` once. All but `check-model.sh` need Docker running; `check-model.sh` needs `jq`, and `check-stt.sh` needs `uv`. Report each run's output beside the number it backs, with the machine and the model.

On the real model, a script draws on the usage limits of the developer's Claude login, or with `MODEL_PROVIDER=claude-api` bills the API key in `.env`: run one only when asked, or when the measurement is the point of the change. `MODEL_PROVIDER=fake` costs nothing and still exercises everything else. `check-model.sh` takes these as its `PROVIDER` argument instead.

Scripts that run their own voice publish a copy of `agents/` without the `model:` lines, so the model a run names is the one that answers, and print the model the turns recorded. Those with their own database and ports leave a running `scripts/run.sh` alone, refuse a port already taken and name ports to use instead, and drop their database on exit.

| Script | What it proves | Arguments | What it starts | Real model |
|---|---|---|---|---|
| `check-model.sh` | Scripted turns in one session through the model service: each streamed reply, its time to first text and usage | `[MODEL] [PROVIDER] [TURNS]`, defaults `claude-sonnet-5-5`, `claude-subscription`, 3 | Its own model service on `MODEL_PORT` (8091 unless set); no database | Yes, unless `PROVIDER` is `fake` |
| `compare-models.sh` | The same typed turns with each model: each stage's median and 90th percentile, and the share of the prompt read from cache | `[TURNS] [MODEL...]`, defaults 5, Sonnet and Haiku | Its own database, model service and voice (ports 18091, 18080) | Yes, unless `MODEL_PROVIDER=fake` |
| `performance-test.sh` | The speed test, then the memory test, for each model and effort, into a new dated file under `docs/measurements/` (below) | Flags below | Its own database; a fake model service and voice that record earlier sessions (18190, 18180); a model service per effort (18191, 18192); a voice per effort and model (18181 to 18186); for the memory test, a fake model service with the conversation's agent turns and a voice taking long turns (18193, 18187) | Yes, unless `MODEL_PROVIDER=fake`; a full run takes an hour or more of the subscription |
| `check-tts.sh` | One reply spoken through Kokoro as the model streams it, played in real time: time to first audio, any wait for a later phrase | None | Kokoro in compose (the first start pulls a 4.5 GB image) | No |
| `check-stt.sh` | A sentence Kokoro speaks, streamed into speech-to-text at its pace: the text, the time from the audio's end to the final text, and the end-of-turn check on a finished and an unfinished sentence | None; `STT_MODEL` picks Moonshine's size | The speech-to-text service (built) and Kokoro in compose | No |
| `check-speak.sh` | Spoken turns end to end, a Go program playing the browser: what voice heard, each reply, the time from the sentence's last packet to the reply's first audio, voice's stage times, and how soon an interrupted reply stops. Then greetings, in sessions whose agent opens, each with its own context line: first audio from the session's start and from the audio connection coming up, and voice's stage times; session 1, the coldest, apart, then median and 90th percentile | `[TURNS] [MODEL...]`, defaults 3, Sonnet and Haiku; `GREETINGS` sessions, 10 unless set, 0 for none | Kokoro and speech-to-text in compose, plus its own database, model service and voice (ports 18091, 18080) | Yes, unless `MODEL_PROVIDER=fake` |
| `check-page.sh` | What a person at the test page hears: headless Chrome on the real test page takes the greeting and typed turns, each once the reply before has finished sounding. For each, in ms from the press: the words reaching voice, voice's model first text, first phrase ready and first audio sent, the first packet at the browser and its first sound out, beside the test page's own line; the pauses inside each reply; the browser's jitter buffer | `[TURNS] [MODEL]`, defaults 5, Sonnet; `KOKORO=mlx` for Kokoro on MLX, on its own port | Kokoro (compose, or MLX on 18882), plus its own database, model service, voice and test page (ports 18091, 18080, 15173); speech detection is the fake | Yes, unless `MODEL_PROVIDER=fake` |
| `check-summary.sh` | A session's summary is saved after it ends, and how long that took | `[MODEL]`, default `claude-haiku-5-5` | Its own database, model service and voice (ports 18093, 18082); drives the session with the `drive-session` scripts | Yes, unless `MODEL_PROVIDER=fake` |

## performance-test.sh

The speed test ([D46](../../../docs/reference/architecture.md#d46)) runs Haiku, Sonnet and Opus at each prompt size and effort (the model's default and `low`), several conversations per setup, the setups taking turns. Sizes: `small` is the agent with a resume; `large`, its file filled with the repository's docs up to voice's 256 KiB cap; `carried`, that agent continuing a conversation with a full 250,000 characters of carried turns. Per setup it reports the wait from the words reaching voice to the first text (median and 90th percentile) for cold openings, warm openings (part of the prompt cached) and later turns, each with its cached share; voice's prompt stage alone; the conversations a comparison needs; and the prompt tokens each size reached. A failed conversation is recorded with its kind; a usage limit or a failed login stops the run.

The memory test ([D47](../../../docs/reference/architecture.md#d47)) follows, for each effort and model: a real long conversation, recorded through voice as a user's earlier sessions, is continued in a new session and asked each question as a typed turn. Opus 5.5 marks each answer; a question the model answers correctly without the conversation is left out of its score. A failed recording stops the memory test, since every later one records the same way. Per setup it reports the answers correct or partial, wrong, missing and unmarked, in all and per label (said early or late, once or more, gist or detail, one fact or two); the questions left out and the checks without the conversation that failed or stayed unmarked; and the wait for the answers. It names the source and both files' sha256, with scores only, never a question or an answer.

The memory test reads two files from `VOICE_GUIDE_MEMORY_DIR`, outside the repository (`~/Library/Application Support/voice-guide/memory-test` unless set):
- `conversation.json`: the source's name and link, the narrator, and each session's turns as `{role, content}`, the role `user` or `agent`;
- `questions.json`: the conversation file's sha256, and each question with its expected answer, the session and passage it comes from, and its labels.

`memory-example/` holds a made-up pair in that shape. The folder is kept, not cached, since the questions are written by hand. A missing or malformed file, questions written for another conversation, or a conversation longer than the carried turns' limit refuses the memory test. Each answer is kept in that folder.

Flags, defaults in brackets:
- `--count N`: conversations per setup (5).
- `--effort default|low`: one effort (both).
- `--quick`: Haiku only.
- `--sizes small,large,carried`: the sizes to run (all three).
- `--turns N`: typed turns per conversation (all four).
- `--budget DOLLARS`: needed for `MODEL_PROVIDER=claude-api`; stops before a call whose largest possible cost would pass it, marking included.
- `--speed-only`, `--memory-only`: one of the two tests.
- `--memory-count N`: memory conversations per setup (1).
- `--conversation FILE`, `--questions-file FILE`: another pair of files.
- `--questions N`: the first N questions (all).
- `--check-marker FILE`: only compares the marker's grades with a hand-marked file and prints how often they agree.

## Before and after

A change meant to make something faster is measured before and after with the same script, arguments and machine. The speed test can't yet compare two versions in one run, so run it on each version at about the same time of day.
