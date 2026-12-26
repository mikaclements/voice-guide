# voice-guide

AI agents your users talk to out loud, embedded in your product, that remember them between sessions.

Early development: English only, runs on one machine, not deployed anywhere yet.

voice-guide gives an AI agent a voice and the context it needs. Speech-to-text (Moonshine), the end-of-turn check (Smart Turn) and text-to-speech (Kokoro) run on your machine.

- The agent's reply is spoken as it streams, and typing works throughout.
- The agent knows when the user has finished, can be interrupted mid-sentence, and can open the conversation itself.
- When a session ends, the agent writes a summary, and its next session with that user opens with it.
- A product embeds an agent in a few lines of HTML. Its server holds a secret product key and starts each session; the user's browser gets only a ticket for that session. At the end, a signed webhook sends the product's server the transcript and summary.
- Each agent is a Markdown file: its persona, the context it needs and how it sums up a session.

<a id="quickstart"></a>
## Quickstart

You need Docker (Docker Desktop or OrbStack) running (`docker info`), and a Claude API key from the [Claude Console](https://platform.claude.com/) to pay for replies. Without a key it runs free, with fake replies.

1. Get the code:

   ```sh
   git clone https://github.com/mikaclements/voice-guide.git
   cd voice-guide
   ```

2. Start it:

   ```sh
   scripts/up.sh
   ```

   The first run asks for your Claude API key, typed unseen (Enter alone picks fake replies), saves it in `.env`, then builds and downloads everything, which takes a while. It's ready when it prints `ready: open http://127.0.0.1:5173`.

3. Open http://127.0.0.1:5173 and talk to the mock interviewer, as [the next section](#sample-interviewer) describes.

4. Ctrl-C stops it. `scripts/up.sh down` removes the containers; the database keeps your sessions.

<a id="sample-interviewer"></a>
## Test it with the sample interviewer

http://127.0.0.1:5173 is the test page. It acts as a product: its own server holds a development product key and starts each session for a sample user, sending their resume.

1. On the Test tab, pick the mock interviewer, press Start and allow the microphone.
2. It greets you by the resume's name and asks about the resume. Your words show as they're heard; once you stop speaking, the reply streams in and is spoken as it arrives. Under each reply are its timings: from the end of your speech to its first sound, or for the greeting and typed turns, to its first text and first sound.
3. Mute stops the microphone. Sending a message while the agent speaks interrupts it, as speaking over it does. End finishes the session. A new conversation starts fresh; to pick up where you stopped, continue one, as the next section says.

### Start with your own settings, and read past sessions

Beside the agent, the Test tab's form holds:

- Conversation: new, or one of yours with the chosen agent. Continue picks it up: the earlier turns show first, and the agent says where you stopped. When voice refuses to continue one, such as after another tab continued it, the form says why and reloads the list, so Continue again picks up its newest session.
- Voice and speed (optional): a voice from `/v1/voices` and a speed from 0.5 to 2; empty uses the agent's own.
- Documents: one per document of session context the agent asks for at its start, filled from `seed/local/` or `seed/placeholder-user/`. Voice refuses an empty one, and the test page shows why.

Under the form are the sample user's conversations, newest first, each with its agent, times, whether its summary is coming, and the newest summary; press one to read the summary, or why it has none. Delete, after a confirm, deletes a conversation for good in every browser: a session running in it ends, and voice-guide keeps the record but never shows or uses it again. Press Refresh after ending a session; the summary arrives a few seconds later.

<a id="your-own-data"></a>
### Use your own interviewer and resume

- The interviewer: `agents/mock-interviewer.md`, a settings block between `---` lines, then the persona in plain prose ([Tune it](#tune) lists the settings). After editing it, restart `scripts/up.sh` or `scripts/run.sh`, which publishes it as a new version.
- Your resume: `seed/local/resume.md`, Markdown or plain text.
- You, as a user: `seed/local/reference.txt`, any ID you choose. A new ID is a new user, with no conversations to continue.

`seed/local/` is git-ignored, so your resume is never committed. A file you leave out falls back to the invented sample in `seed/placeholder-user/`. The test page reads these files each time it needs them, so changes need no restart.

<a id="test-agents"></a>
### Make test agents on the test page

The test page's Agents tab (`#agents`) makes and changes agents. It lists every agent file with its published version, or "not published", then New agent. Test agents live in `seed/local/agents/`, git-ignored. `scripts/up.sh` and `scripts/run.sh` keep separate databases, so an agent published under one is "not published" under the other until you publish it there.

- Picking an agent fills the form with its published settings. Lists are comma-separated, and the schema is JSON. The agent's model is Sonnet or Haiku, the models a spoken reply can use; the summary's may also be Opus, since nobody waits on it; Other takes any name. An empty model means `VOICE_MODEL`, or for the summary, the agent's model; an empty voice or speed means voice's default. The summary's documents are checkboxes of the session context names, and one you remove from the session context is dropped, with a note; documents only the summary reads go under Summary only.
- Publish writes the form to the agent's file, then publishes the file with the development product key, which the browser never sees. It says `published version 3`, `unchanged, version 3`, or why voice-guide refused it. The form keeps your edits until voice-guide takes them; the file keeps what was refused, and Revert refills only the form from voice-guide.
- The form rewrites the whole file, dropping comments and layout in the settings block. A file changed in your editor since the test page listed it isn't overwritten: reload the test page. A file changed since its version was published is flagged when picked; publish it as it is first to keep those edits.
- New agent starts an empty form with a fresh `id`; its first Publish writes a file named for it, as version 1. Clone, for an agent with no edits waiting, does the same with that agent's settings and "(copy)" after the name.
- Publish the file as it is sends the file on disk: one never published, or one changed in your editor. Two files with one `id` are marked and not published until one gets a new `id`.
- Shipped agents, in `agents/`, are read-only and have no Delete: their files are tracked, and `scripts/run.sh` publishes them at every start.
- Delete, for a published test agent, asks to confirm, deletes the agent in voice-guide and moves its file to `seed/local/agents/deleted/`. The Test tab stops offering it; a running session with it finishes, and past conversations stay. Publishing the file again brings it back. A refusal says why and leaves the file in place.
- Agents published whose files were since removed are listed last as "published, no file", with Delete only.

<a id="other-device"></a>
### Use the test page from another device

To use the test page from another device of yours, run `scripts/run.sh` or `scripts/web.sh` behind an HTTPS proxy on this machine that only your devices can reach (browsers give the microphone only over HTTPS). Set `WEB_ALLOWED_HOSTS` in `.env` to the proxy's exact host names, comma-separated, each with a port only when not 443; `scripts/up.sh` doesn't pass it on. Voice takes audio on this machine's private and loopback addresses; if the device reaches it on another address, set `VOICE_AUDIO_IPS` to `127.0.0.1` and that address, since the setting replaces the default.

Never open the test page to the internet: any device that reaches it holds the development product key's power, every permission and sessions on your account, and can read this checkout's files through the development server.

<details>
<summary>If you hear nothing, or you aren't heard</summary>

- "first sound" under a reply means the audio reached the browser: check the tab isn't muted, and the computer's sound output.
- No "first sound" means the audio connection didn't open, or another tab took it; the test page goes on in text. Press Start again.
- An earlier run holding port 8080, 8091 or 5173 answers instead, or stops `scripts/up.sh` or `scripts/run.sh` from starting. Stop it (`lsof -nP -iTCP:8080 -sTCP:LISTEN` shows what holds a port).
- If you aren't heard: "Listening" shows only once the browser has the microphone, and the button must not say "Unmute". The script's log shows "speech noticed" as you speak. A warning about hearing what you said means the speech-to-text service isn't answering (`docker compose ps stt`).

</details>

<a id="how-it-works"></a>
## How it works

At voice-guide's centre is one service, voice, scaled by running more copies, with four modules: conversation, speech, user context and agents. Speech-to-text, text-to-speech and the model each run as a service beside it, and PostgreSQL holds its data. [ARCHITECTURE.md](ARCHITECTURE.md) shows how they fit, and [the design](docs/reference/architecture.md#how) says why.

<a id="embedding"></a>
## Put an agent on a product

A product puts an agent on its page in two halves. Its server starts each session with the product key. Its page holds the conversation with the drop-in client and gets only the session's `id` and `ticket`. `examples/job-board/server.mjs` is a working server half. [api/openapi.yaml](api/openapi.yaml) describes every route, its errors and the webhook, so a product can generate its client types from it; this section covers what a product needs to start.

`scripts/product-key.sh`, `scripts/webhook.sh` and `scripts/workspace.sh` need Go and act on `scripts/run.sh`'s database, not `scripts/up.sh`'s, so start `scripts/run.sh` first: under `scripts/up.sh`, a key `scripts/product-key.sh` made is refused with `401`.

### Start a session from the product's server

The product's server sends its product key as a bearer credential. `scripts/product-key.sh create` prints a new key, the only time it's shown; on your machine, `VOICE_DEV_PRODUCT_KEY` in `.env` works under either start script. A key's permissions are fixed when it's made: `run_sessions` (the default) runs sessions, `publish_agents` publishes agents, and `--permissions run_sessions,publish_agents` names them; the development key holds both. Give the product's running server a `run_sessions` key alone, and the deploy step that publishes agents a `publish_agents` key, so a leaked server key can't change what an agent says.

`voice.example.com` stands for where voice-guide runs, http://127.0.0.1:8080 on your machine:

```sh
curl https://voice.example.com/v1/sessions \
  -H "Authorization: Bearer <product key>" \
  -H "Content-Type: application/json" \
  -d '{
    "agent_id": "01a1de84-fbfc-7758-9af4-3ced6d8a90cc",
    "request_id": "<a new UUID for each start>",
    "user": "<your own ID for this user>",
    "session_context": [{ "name": "resume", "content": "<resume text>" }],
    "voice": "bf_emma",
    "speed": 1.1
  }'
```

- `agent_id`: the `id` in the agent's file; this one is the mock interviewer. `GET /v1/agents` lists the agents, with the documents each needs.
- `request_id`: a new UUID for each start. Sending it again returns the same session, so a retry after a lost reply starts nothing new.
- `user`: the product's own stable ID for the user, not a name or email address. The same ID is the same user, so the agent remembers them.
- `voice` and `speed` (optional): the voice, such as `bf_emma`, and how fast, `0.5` to `2`, `1` being the voice's own pace. They override the agent file's, which override voice's defaults. `GET /v1/voices` lists the voices. A start naming a voice is refused with `503` while the text-to-speech service can't be reached; one naming none never asks it.
- `continues` (optional): the newest session of a conversation to continue, below.
- `session_context`: what the product knows about the user, as named documents: every name the agent's file lists under `session_context`, and any its summary lists under `documents`, each once and not empty. A document only the summary lists reaches the summary, never the agent while it talks; the summary is told not to restate it, but what it says of it reaches the agent's next session. At most 280,000 characters in all by default, about 100,000 tokens (`VOICE_SESSION_CONTEXT_MAX_CHARS`); more is refused with `413`.

The reply is `201 Created`, or `200 OK` for a repeated `request_id`:

```json
{
  "id": "<session ID>",
  "agent_id": "01a1de84-fbfc-7758-9af4-3ced6d8a90cc",
  "agent_version": 1,
  "voice": "bf_emma",
  "speed": 1.1,
  "started_at": "<RFC 3339 time>",
  "ticket": "<ticket>"
}
```

The product's server hands its page `id` and `ticket`, nothing else. A repeat whose session has ended also carries `ended_at`, and one past the ticket's four hours has no `ticket`: start a new session with a new `request_id`.

A user talks to an agent in one session at a time. A new start ends the user's live session with the same agent, as ending it would, and its summary starts at once; the browser holding it learns at its next turn. Sessions with other agents carry on. For an agent that `reads` its session summaries, the new session carries, word for word, the sessions whose summary isn't written yet, the newest 250,000 characters (`VOICE_CARRIED_MAX_CHARS`), so it picks up where the user left off.

To continue a conversation, add `continues` with the ID of its newest session. The new session is a start like any other, with the agent's newest version, the documents sent now and this start's voice and speed, and carries the conversation's earlier turns, the newest 250,000 characters, for every agent. A live newest session is ended first. The session must be the same user's and agent's; [openapi.yaml](api/openapi.yaml) lists the refusals.

Errors are problem details (`application/problem+json`) whose `detail` says what to fix; `503` means send the same request again.

The product's server ends a session with `POST /v1/sessions/<session ID>/end` and its key. The answer, `200` with the session now carrying `ended_at`, is the same to a repeat.

### Hold the conversation on the product's page

The product's page loads the drop-in client from voice-guide, which defines the `<voice-guide-session>` element, and hands the element the session's `id` and `ticket`:

```html
<button id="start">Practice</button>
<voice-guide-session id="practice"></voice-guide-session>
<script type="module" src="https://voice.example.com/client/voice-guide.js"></script>
<script type="module">
  const element = document.getElementById("practice");
  element.addEventListener("voice-guide-ended", (e) => console.log("over:", e.detail.reason));
  document.getElementById("start").onclick = async () => {
    const { id, ticket } = await (await fetch("/api/practice", { method: "POST" })).json();
    element.join({ session: id, ticket });
  };
</script>
```

The element opens the audio, asks for the microphone, plays the agent and shows the transcript, with typing, Mute and End. A session that continues a conversation shows the earlier sessions' turns first, read with the ticket from `GET /v1/sessions/<session ID>/conversation`, which the product's page may also call while the session is live.

- Serve the product's page over https (or on localhost): browsers offer the microphone nowhere else.
- Call `join` from the user's own click: browsers play sound only after the user has interacted with a page.
- Pass the ticket only through `join`, never as an attribute, which session-replay scripts copy to their own servers.

<details>
<summary>The element's methods, events and styling</summary>

| | |
|---|---|
| Methods | `join({ session, ticket })` joins the session, leaving any earlier one live, as removing the element does. `end()` ends it, as End does: it resolves once voice-guide has ended it, and rejects when End didn't reach voice-guide, which leaves it live |
| Attribute and properties | `api` attribute: voice-guide's base URL, when the script came from elsewhere. `session` property: the session it holds. `screenInput` property: what the product's page shows, as `{ name, content }` text blocks (names of lower-case letters, digits and `_`, at most 32, other than `instructions`, `transcript`, `screen` and `documents`), set whenever it changes. Each changed block goes to the agent with the next turn or the agent's opening: at most 40,000 characters at once (`VOICE_SCREEN_INPUT_MAX_CHARS`), more refused. A block left out isn't sent again. The agent reads the newest block of each name, and earlier ones only as where they changed |
| Events | `voice-guide-ended`, once the session is over for the element: `detail.reason` is `ended`, `expired` (past the ticket's four hours) or `unusable`, with `detail.session`. `voice-guide-error`, just before an `unusable` end: `detail.message`, and voice-guide's `status` and problem `type` when it answered. `voice-guide-screen-refused`, with `detail.name` and `detail.message`: a `screenInput` block can't be used, such as one over its limit; the session goes on without it, over HTTP too, until the block changes. `voice-guide-ready`, once, with `detail.session`, when the session can take the user's words: at the greeting's first sound for an agent that speaks first, else once voice-guide says so; at once without audio, or when the browser won't play the agent until the user presses; at most 30 s after the audio connection opens. Until then the status line says "Getting ready" and the microphone stays muted. A loading screen of the product's own must come down at this event, so the user can see the element's button to hear the agent |
| Styling | Custom properties `--voice-guide-font`, `-color`, `-background`, `-border`, `-radius`, `-accent`, `-accent-text`, `-quiet-color`, `-height`. Parts `frame`, `status`, `hear`, `transcript`, `message` (with `you` or `agent`, and `earlier` for the turns of the sessions this one continues), `divider` (the rule under those), `who`, `notes`, `note`, `form`, `input`, `send`, `mute`, `end`, styled as `voice-guide-session::part(send)` |

</details>

<a id="webhook"></a>
### Hear when a session ends

`scripts/webhook.sh set <URL>` sets the product's webhook: https, or http on localhost or a loopback address. The first `set` prints the signing secret, the only time it's shown; a later `set` keeps it, and `scripts/webhook.sh rotate` prints a new one. Once a session ends and its summary is written, or has failed, voice-guide posts it there as JSON, with the headers `webhook-id`, `webhook-timestamp` (Unix seconds) and `webhook-signature`:

```json
{
  "id": "<delivery ID, the same as webhook-id>",
  "type": "session.ended",
  "timestamp": "<when the session ended, RFC 3339>",
  "data": {
    "id": "<session ID>",
    "user": "<your own ID for this user, as sent at the start>",
    "agent_id": "01a1de84-fbfc-7758-9af4-3ced6d8a90cc",
    "agent_version": 1,
    "conversation": "<the conversation's first session ID>",
    "continues": "<the session this one continues, or null>",
    "started_at": "<RFC 3339 time>",
    "ended_at": "<RFC 3339 time>",
    "turns": [
      { "seq": 1, "words": "", "reply": "<the agent's greeting>", "cut": false },
      { "seq": 2, "words": "<what the user said>", "reply": "<the reply, as far as the user heard it>", "cut": true }
    ],
    "turns_left_out": 0,
    "summary": "<the agent's summary, or null when none was written>",
    "summary_status": "<written, or none when no summary was written>",
    "summary_data": {
      "scores": [
        { "area": "clarity", "score": 72, "reason": "<why this score>" },
        { "area": "depth", "score": 40, "reason": "<why this score>" }
      ]
    }
  }
}
```

- An opening, the first turn when the agent speaks first, has empty `words`. `cut` says the user interrupted the reply.
- `summary_data` is null unless the agent's summary has a `schema`; then it is an object in that shape, as the model wrote it, so check its fields on your server. When the model's answer isn't an object of at most 64 KiB twice in a row, the data is dropped and the summary still comes.
- A body holds at most 256 KiB; a longer session leaves out its earliest turns, counted in `turns_left_out`, never the summary or its data.
- Check the signature: the HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the bytes the base64 after `whsec_` decodes to, is the base64 after `v1,` in `webhook-signature`. This is the Standard Webhooks scheme, so its libraries verify it; `verifyWebhook` in `examples/job-board/server.mjs` does it in Node, and refuses a timestamp more than five minutes off.
- Answer any 2xx within 15 s. Any other answer, or none in time, is sent again with the same `webhook-id` for about 15 hours, so drop an ID already handled.
- `410 Gone` stops deliveries until the URL is set again; that session, and any ending while they are stopped, are never sent.

<a id="past-sessions"></a>
### Read past sessions

The product's server reads its users' sessions back with its key, for a history page or to catch up on a missed delivery. These routes take no ticket, so a page can't read them.

```sh
curl "https://voice.example.com/v1/users/<your own ID for this user>/sessions?limit=20" \
  -H "Authorization: Bearer <product key>"
```

The reply lists the user's sessions, newest first, a page at a time, each as a delivery's `data` holds it but without turns, plus `agent_name` (as in the version the session ran on) and `continued_by`.

- Percent-encode the user ID as one path segment (`encodeURIComponent` in JavaScript): a raw `/`, `#`, `?` or `%` names something else.
- A conversation is a session and the sessions that continued it, named by its first session's ID. To show each conversation once, skip sessions whose `continued_by` is set; the one left is the newest, the one to continue.
- `GET /v1/sessions/<session ID>` reads one session with every turn as the user heard it: about 220 KiB for two hours of talk.
- `summary_status` is `pending` from the end until the summary is written, some seconds, longer on a slow summary model; then `written`, or `none` when the agent asks for none, the user said nothing, or writing failed. While `pending`, read again, waiting longer each time: a failed summary is retried for about 15 minutes before turning `none`.

### Delete a conversation

When a user deletes a conversation, the product's server sends `DELETE /v1/users/<user ID>/conversations/<conversation ID>` with its key, the conversation named by the `conversation` of any of its sessions. It answers `204`, also to a retry. A live session of it ends, and nothing shows or uses it again, but nothing is removed, so tell users a deleted conversation is kept, out of sight.

### Publish an agent

A key holding `publish_agents` publishes one of the workspace's agents from its file, whose `id` must be the one in the path:

```sh
curl -X PUT https://voice.example.com/v1/agents/01a1de84-fbfc-7758-9af4-3ced6d8a90cc \
  -H "Authorization: Bearer <product key with publish_agents>" \
  -H 'Content-Type: text/markdown' \
  --data-binary @agents/mock-interviewer.md
```

Use `--data-binary`, never `-d`, which strips the newlines. `201` means a new version and `200` that the file is the newest already, with nothing saved; both are success.

<a id="read-an-agent"></a>
### Read an agent

`GET /v1/agents/<agent ID>` with a `publish_agents` key answers with the agent at its newest version, under its file's names, plus `version` and `published_at`, in UTC. A setting the file leaves out is `null`, so voice's default applies; a list it leaves out is `[]`, and a missing `description` is `""`.

### Delete an agent

`DELETE /v1/agents/<agent ID>` with a `publish_agents` key marks the agent deleted, removing nothing, and answers `204`, also to a retry. No new session starts with it; a live one runs to its end, and past sessions with it are listed and read as before. Publishing its file again makes it active, with no new version if the file is unchanged, so while the file stays in a folder the publish script reads, the next publish brings it back.

<a id="new-workspace"></a>
### One workspace for each product

Each product gets its own workspace, with its own agents, product keys and webhook. `scripts/workspace.sh create <name>` adds one and prints its ID and first product key, the only time the key is shown. The other scripts act on the workspace in `VOICE_WORKSPACE_ID`. A product's agent files live in their own folder outside `agents/`, each with its own ID, since an agent's ID is unique across workspaces; `VOICE_AGENTS_DIR=<the product's agents folder> VOICE_WORKSPACE_ID=<ID> scripts/publish.sh` publishes them. Start `scripts/run.sh` first, as for the scripts above.

<a id="embedded"></a>
## Try it embedded

`examples/job-board/` is the test embedding: a small job board whose server puts the mock interviewer on its page through the drop-in client, as a real product would. Unlike the test page, it also checks the webhook.

### Run it

It runs beside `scripts/run.sh`, not `scripts/up.sh`, so it needs what [Faster text-to-speech on an Apple silicon Mac](#faster) lists: Docker, Go, Node and OpenSSL.

1. Start `scripts/run.sh` and leave it running.
2. In another terminal, point the [webhook](#webhook) at the test embedding and keep the signing secret it prints (if the workspace has a webhook already, `scripts/webhook.sh rotate` prints a new one):

   ```sh
   scripts/webhook.sh set http://127.0.0.1:5190/webhook
   ```

3. Add the line `JOB_BOARD_WEBHOOK_SECRET=whsec_...` to `.env`, with that secret.
4. Serve the test embedding and open http://127.0.0.1:5190:

   ```sh
   scripts/demo.sh
   ```

### Use your own data

The test embedding uses the test page's resume and user ([Use your own interviewer and resume](#your-own-data)), read when `scripts/demo.sh` starts, so restart it after changing them.

### What it tests

The contract between a product and voice-guide, end to end:

1. The key stays on the product's server, which starts the session; its page gets only the session's ID and ticket.
2. The product sends what it already knows: its own ID for the user, and their resume, which voice-guide checks against what the agent's file asks for and the interviewer asks about.
3. A ticket works for one session, until it ends or four hours pass.
4. The embedding is a few lines: its page loads the drop-in client from voice-guide and hands its element the session and ticket.
5. The agent opens the conversation. The microphone stays muted until the greeting starts, so a "hello" into the silence can't interrupt it; from then on, the user can interrupt.
6. The conversation is spoken: you speak, pause, and the interviewer answers out loud; the transcript follows the newest line.
7. The product hears the end: voice-guide posts the transcript and summary to the test embedding's webhook, signed, and its page shows the interview feedback.

It doesn't test accounts, since every visitor is the same user, or a hosted deployment.

<a id="faster"></a>
## Faster text-to-speech on an Apple silicon Mac

`scripts/run.sh` runs voice, the model service and the test page on the Mac, with the database and speech-to-text in Docker. It's the way to develop voice-guide, and to faster text-to-speech: Kokoro on the Mac's GPU through Apple's MLX. It keeps its own database, apart from `scripts/up.sh`'s, and uses the same ports, so stop `scripts/up.sh` first.

You need, besides Docker:
- [Go](https://go.dev/dl/), the version in `go.mod` (`go version`);
- Node 26, the version in `.node-version` (`node --version`);
- OpenSSL, for the local signing keys (`openssl version`; macOS has it);
- for faster text-to-speech, an Apple silicon Mac (M1 or later) on macOS 14 or later, and [uv](https://docs.astral.sh/uv/) (`brew install uv`, or `curl -LsSf https://astral.sh/uv/install.sh | sh`).

Start it with `scripts/run.sh`, or for faster text-to-speech on Apple silicon:

```sh
KOKORO=mlx scripts/run.sh
```

The first run asks for the Claude API key as `scripts/up.sh` does, unless `.env` has one, and takes a few minutes. It's ready when it logs `ready: open http://127.0.0.1:5173`. Ctrl-C stops it.

`KOKORO=mlx` on the command line lasts one run, unless that run creates `.env` ([Choose your setup](#setup)). To keep it, add `KOKORO=mlx` to `.env`; remove it to go back to Docker.

<a id="setup"></a>
## Choose your setup

Two ways to start:
- `scripts/up.sh` ([Quickstart](#quickstart)): everything in Docker; replies from `claude-api` or `fake`, text-to-speech from Kokoro in Docker.
- `scripts/run.sh` ([Faster text-to-speech on an Apple silicon Mac](#faster)): every option below, `claude-subscription` and `mlx` included.

Where replies come from, `MODEL_PROVIDER`:
- `claude-api` (default): Claude through its API, billed to your `ANTHROPIC_API_KEY`, about a fifth of a cent a turn on Sonnet 5.5. The fastest.
- `claude-subscription`: Claude Code signed in on this Mac, counting against your Claude subscription, with no key. Slower, varying by the hour.
- `fake`: every reply, the greeting included, is the same set line. Free, for trying everything else; Enter at the key prompt picks it.

Where text-to-speech runs, `KOKORO`:
- `mlx` (recommended on Apple silicon, and faster): Kokoro on this Mac's GPU through Apple's MLX. Needs uv; downloads 0.9 GB the first time, into `~/Library/Caches/voice-guide/`, and uses about 0.7 GB of memory.
- unset (any Mac): Kokoro in Docker, on the CPU. Needs nothing more; downloads 4.5 GB the first time.

On an Apple M3 Pro, a reply starts about 1.6 s after you stop talking with the API and `mlx` on Sonnet 5.5 (1.4 s on Haiku 5.5), and about 2.6 s with the subscription and Docker. The design gives the times of [the model](docs/reference/architecture.md#the-model), [text-to-speech](docs/reference/architecture.md#text-to-speech) and [each stage of a turn](docs/reference/architecture.md#timing).

The run that creates `.env`, usually the first, saves into it `ANTHROPIC_API_KEY`, `KOKORO` and `MODEL_PROVIDER` given or exported in your shell. Later, a setting given in the shell lasts one run; to change one for good, edit `.env` and restart. A key exported in your shell wins over `.env`'s, and the scripts say so when they differ.

<a id="tune"></a>
## Tune it

Change a setting in `.env` (a value on the command line wins), then restart `scripts/up.sh` or `scripts/run.sh`:

| Setting | Default | What it changes |
|---|---|---|
| `VOICE_MODEL` | `claude-sonnet-5-5` | The model for agents whose file names none |
| `MODEL_PROVIDER` | `claude-api` | Where replies come from: see [Choose your setup](#setup) |
| `KOKORO` | unset | Where text-to-speech runs: unset (Docker) or `mlx`; see [Choose your setup](#setup) |
| `VOICE_TTS_VOICE` | `af_heart` | Kokoro's voice for sessions that name none, at its own pace |
| `STT_MODEL` | `small` | Speech-to-text's model size: `tiny`, `small` or `medium` |
| `VOICE_PAUSE` | 0.2 s | The pause in your speech before voice-guide checks whether you've finished |
| `VOICE_MAX_WAIT` | 3 s | How long voice-guide waits for more when that check says you haven't finished |
| `VOICE_INTERRUPT_SPEECH` | 0.2 s | How long you must speak over the agent before it stops |
| `VOICE_SPEECH_THRESHOLD` | 0.5 | How sure speech detection must be that a sound is speech |
| `VOICE_MAX_SPEECH` | 2 min | The longest turn of speech |
| `VOICE_TURN_TIMEOUT` | 20 s | The longest a reply may take |
| `VOICE_SESSION_IDLE` | 5 min | How long a session goes with no turn, speech or screen change before it ends |

Only `scripts/run.sh` passes the settings below on, to voice and the model service. `scripts/up.sh` gives the model service only `MODEL_PROVIDER` and `ANTHROPIC_API_KEY`, and fixes its address and port.

| Setting | Default | What it changes |
|---|---|---|
| `VOICE_USER_CONTEXT_MAX_CHARS` | 20,000 | The most characters of a user's past session summaries loaded into a session, about 5,000 tokens; whole items only, newest first |
| `MODEL_HOST` | `127.0.0.1` | The model service's address, an IP address; this machine only unless set |
| `MODEL_PORT` | 8091 | The model service's port, 1 to 65,535 |
| `MODEL_REPLY_TIMEOUT_MS` | 15,000 | The longest one reply may run, 1,000 to 600,000 |
| `MODEL_BACKGROUND_REPLY_TIMEOUT_MS` | 120,000 | The longest an ask outside any session, such as a summary, may run, 1,000 to 600,000 |
| `MODEL_MAX_CONCURRENT_REPLIES` | 4 | Replies in progress at once, 2 to 64; more are refused. Asks outside any session take at most one place, so live turns keep the rest |
| `MODEL_MAX_BODY_BYTES` | 4,194,304 | The largest request body in bytes, 1,024 to 16,777,216; larger is refused |
| `MODEL_MAX_TOKENS` | 1,024 | With `claude-api`, the longest reply in tokens, 1 to 8,192; a live reply whose model can't turn thinking off gets 4,000 more for thinking |
| `MODEL_EFFORT` | unset | With `claude-api` or `claude-subscription`, the effort every live reply asks for, `low`, `medium` or `high`, or `default` for each model's own, in place of each model's row (`low` for each); for the performance test |
| `MODEL_MAX_SESSION_PROCESSES` | 4 | With `claude-subscription`, the session processes kept between turns, 0 to 64; 0 keeps none |
| `MODEL_SESSION_PROCESS_IDLE_MS` | 300,000 | With `claude-subscription`, how long an unused session process is kept, 1,000 to 3,600,000 |
| `MODEL_FAKE_FIRST_TEXT_MS` | 800 | With `fake`, the wait before a reply's first text, 0 to 60,000 |
| `MODEL_FAKE_CHARS_PER_SECOND` | 200 | With `fake`, how fast a reply's text arrives, 1 to 100,000 |
| `MODEL_FAKE_REPLIES` | none | With `fake`, a JSON file listing replies, used in order and starting over after the last; unset, every reply is the same |

An agent is tuned in its file, such as `agents/mock-interviewer.md`. Its settings block comes first:
- `id`, `name` and `description`: which agent it is; a product's server names it by `id` to start a session;
- `opens`: who speaks first, `agent` or `user`;
- `reads`: `[session_summary]` lets the agent read its own summaries of the user's earlier sessions; left out, it reads none;
- `session_context`: the documents, by name, the product must send at the start;
- `summary`: how the agent sums up a session for next time, a string or a mapping (below);
- `model`: the model that answers its turns, and writes its summary unless the summary names its own; `VOICE_MODEL` unless set;
- `voice` and `speed`: the voice its replies are spoken in, and how fast, `0.5` to `2`; voice's defaults unless set. Publishing refuses a voice the text-to-speech service doesn't list, or publishes with a warning when it can't ask.

The summary's mapping holds the `instruction`, and optionally:
- `model`: the model that writes the summary;
- `schema`: a JSON Schema of your own, written as YAML, for a structured part of the summary. Its top level is `type: object`, and every part has a `type`, or `anyOf`, `enum` and the like. An agent that should steer toward what the schema asks says so in its persona;
- `documents`: the documents the summary reads, by name. One also under `session_context` reaches the agent too; one only here, only the summary.

For example, a score from 1 to 100 for each area, with a reason, judged against a document of the answers the session should have covered, which the agent never sees:

```yaml
summary:
  instruction: In under 150 words, tell the user what went well and what to practise; score each area you covered.
  model: claude-opus-5-5
  schema:
    type: object
    required: [scores]
    properties:
      scores:
        type: array
        items:
          type: object
          required: [area, score, reason]
          properties:
            area: {type: string}
            score: {type: integer, minimum: 1, maximum: 100}
            reason: {type: string}
  documents: [answer_key]
```

The summary's one call writes the text and the data; the data reaches the product as `summary_data` ([the delivery](#webhook), [past sessions](#past-sessions)). On the Claude API, bounds such as `minimum` and `maximum` guide the model without holding it to them, so check them on your server.

The persona follows the settings block, in plain prose. `scripts/up.sh` and `scripts/run.sh` publish a changed file as a new version when they start; sessions already running keep their version.

<a id="development"></a>
## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setting up for development, the checks (`scripts/check.sh` runs every check CI runs), the commands and where everything lives. [ARCHITECTURE.md](ARCHITECTURE.md) explains how voice-guide works, and `docs/reference/` holds the full design and standards.

## Licence

Licensed under the Apache License 2.0 ([LICENSE](LICENSE)). Copyright 2026 Mika Clements.
