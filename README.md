# voice-guide

AI agents your users talk to out loud, embedded in your product, that remember them between sessions.

Early development: English only, runs on one machine, not deployed anywhere yet.

voice-guide is a service that gives an AI agent a voice and the context it needs. It hears the user, works out when they've finished, streams the agent's reply as speech, lets the user cut in, and remembers what the agent learned about this user. Speech-to-text (Moonshine), end-of-turn detection (Smart Turn) and text-to-speech (Kokoro) all run on your machine.

A product, such as a job site, puts an agent on its own page in a few lines of HTML. Its server holds a secret product key and starts each session. The user's browser only ever gets a ticket: a pass for that one session.

- **Talk, don't type.** The agent's reply is spoken as it streams, and typing works throughout.
- **Natural turn-taking.** The agent knows when you've finished, you can interrupt it mid-sentence, and it can open the conversation itself.
- **Agents remember.** When a session ends, the agent writes a summary, and the next session with that user opens with it.
- **Embeds in a product.** The drop-in client puts a `<voice-guide-session>` element on the page, and a signed webhook goes to the product's server with the transcript and summary when a session ends.
- **Agents are Markdown files.** Each holds the agent's persona, the context it needs and how it sums up a session.

<a id="quickstart"></a>
## Quickstart

What you need installed:
- Docker (Docker Desktop or OrbStack), running (`docker info`).
- A Claude API key from the [Claude Console](https://platform.claude.com/), which pays for the replies. Without one you can still run it free, with fake replies.

1. Get the code:

   ```sh
   git clone https://github.com/mikaclements/voice-guide.git
   ```

   ```sh
   cd voice-guide
   ```

2. Start it:

   ```sh
   scripts/up.sh
   ```

   The first run asks for your Claude API key, which you paste unseen (Enter alone gives free fake replies instead), and saves it into `.env`. It then builds and downloads everything, which takes a while the first time. It's ready when it prints `ready: open http://127.0.0.1:5173`.

3. Open http://127.0.0.1:5173 and talk to the mock interviewer, as [the next section](#sample-interviewer) describes.

4. Stop it with Ctrl-C in the same terminal. `scripts/up.sh down` removes the containers; the database keeps your sessions for next time.

<a id="sample-interviewer"></a>
## Test it with the sample interviewer

http://127.0.0.1:5173 is voice-guide's web page. It plays the part of a product: its own small server holds a development product key and starts each session for a sample user, sending their resume. So you can talk to an agent without building anything.

1. Open http://127.0.0.1:5173, which opens on the Test tab, pick the mock interviewer, press Start and allow the microphone.
2. It greets you by the resume's name, asks about the resume, and follows up on your answers:
   - your words show as they're heard;
   - once you finish speaking, the reply streams in and is spoken as it arrives;
   - under each reply are its timings: from when you finished speaking to its first sound, or, for the greeting and a typed turn, to its first text and first sound.
3. Mute stops the microphone. Typing works throughout, and sending while the agent speaks cuts it off, as speaking over it does. End finishes the session. A new conversation starts fresh; to pick up where you stopped, continue the conversation, as the next section says.

### Start with your own settings, and read past sessions

The Test tab opens with what a start carries: the agent and what it does, the conversation, then settings of your own, folded under a line saying what they are set to, then one Start button:

- **Conversation:** New conversation, or one of your conversations with the chosen agent, newest first, each with when you last talked and for how long. Pick one and the button reads Continue: the agent says where you stopped and picks up there, and the earlier turns show above the new ones, faded above a rule. A conversation voice refuses to continue, such as one continued from another tab, shows why in the form and starts nothing; the list is read again, so pressing Continue once more picks up its newest session.

- **Voice and speed:** the voice from the list voice offers (`/v1/voices`), and a speed from 0.5 to 2. Left empty, the agent's own are used.
- **Documents:** one text area for each document of session context the agent asks for at its start, filled from `seed/local/` or the sample in `seed/placeholder-user/`. Change one to try the agent with other context; a document you empty is refused by voice, and the page shows its problem.

The conversation has a box of its own beside the form: at its top the agent, whether it is listening, answering or muted, Mute and End; the transcript, always at its newest line (scroll up to reread, and Jump to latest takes you back); and the box to type in, which gives way to Start again once the session is over, or Continue when a conversation is picked. On a phone the conversation shows once a session starts, filling the screen, and the form follows it. Under the form are the sample user's conversations, newest first, each once by its newest session: the agent, when that session started on your own clock (hover for the time in UTC), how long it ran, how many sessions the conversation holds when more than one, a badge while it is live or its summary is coming or won't come, and the conversation's newest written summary's first lines; press one to read the summary whole, or why it has none. Beside each, Continue picks it up, and Delete, after a confirm, deletes the conversation for good in every browser: a session still running in it ends, and voice-guide keeps its record but never shows or uses it again. Press Refresh after ending a session; a summary arrives a few seconds after the end.

<a id="your-own-data"></a>
### Use your own interviewer and resume

- **The interviewer:** `agents/mock-interviewer.md`, a Markdown file: a settings block between `---` lines, then the persona in plain prose. [Tune it](#tune) lists the settings. Edit it and restart `scripts/up.sh` or `scripts/run.sh`, which publishes the change as a new version.
- **Your resume:** `seed/local/resume.md`, in Markdown or plain text.
- **You, as a user:** `seed/local/reference.txt`, any ID you choose. A new ID is a new user, with no past conversations to continue.

`seed/local/` is git-ignored, so your resume never gets committed. A file you leave out falls back to the invented sample in `seed/placeholder-user/`. Restart `scripts/up.sh` or `scripts/run.sh` after changing them.

[Choose your setup](#setup) explains each option.

<a id="test-agents"></a>
### Make test agents on the page

The page has two tabs: **Test**, where you talk to an agent, and **Agents**, where you make and change agents. The address keeps the tab (`#agents`), so a reload stays on it.

The Agents tab's dropdown lists every agent file with the version voice-guide has published, or "not published", then **New agent**. Your test agents live in `seed/local/agents/`, git-ignored like your resume. `scripts/up.sh` and `scripts/run.sh` each keep a database of their own, so an agent published under one shows "not published" under the other until you publish it there too:

- **Pick an agent** to fill the form with its settings as voice-guide holds them, under "Version 2 is published, since" and when. The form has one row per setting of the agent file, in the file's order, and the persona last:
  - Name, description, reads, session context names and the persona are free text, lists comma-separated.
  - The agent's model is Sonnet or Haiku, the models a spoken reply can use, and the summary's may be Opus too, since nobody waits on it; **Other** takes any other name. Empty is the server's model, or for the summary, the agent's.
  - The summary's documents are checkboxes of the session context names. A checked one you remove from the session context is dropped, and the form says so. Documents only the summary reads, which the agent never sees while it talks, go under **Summary only**.
  - The summary's schema is JSON, the speed a number from 0.5 to 2, and an empty voice or speed is the server's.
- **Publish** writes the form to the agent's file, then publishes the file with the development product key, which the browser never sees. It says `published version 3`, `unchanged, version 3`, or "voice-guide refused it" and why, and the form keeps your edits until voice-guide takes them. The Test tab then lists the agent, so you can talk to it at once. The file is written first, so after a refusal it keeps what was refused; **Revert** fills only the form again from voice-guide.
- **The form rewrites the whole file**: comments and layout you wrote by hand in the settings block aren't kept. A file changed in your editor since the page listed it isn't overwritten: reload the page. A file changed after its version was published is flagged when you pick it; publish it as it is first to keep those edits.
- **New agent** starts an empty form with a fresh `id`. Its first Publish writes a file named for it, and version 1.
- **The shipped agents** in `agents/` show read-only, every field greyed out, so the page never changes a tracked file.
- **Clone**, for any agent with no edits waiting, starts a new test agent with the same settings, a fresh `id` and "(copy)" after the name; its first Publish writes its file.
- **Publish the file as it is** sends the file on disk: one never published, which has nothing to fill the form from yet, or one you changed in your editor. Two files with one `id`, such as a copy that kept the original's, are marked and not published until one gets a new `id`.
- **Delete**, for a published test agent, asks you to confirm in the page, then deletes the agent in voice-guide and moves its file to `seed/local/agents/deleted/`. The Test tab stops offering it; a session already running with it finishes, and past conversations with it stay. Publishing the file again brings the agent back. A refusal says why and leaves the file where it was. A shipped agent has no Delete: its file is in the repository, and `scripts/run.sh` publishes it at every start.
- **Agents with no file**, published but with their files since removed, are listed after the files as "published, no file", with Delete only.

<a id="other-device"></a>
### Use the page from another device

The page and voice listen only on this machine. To use the page from your phone or another computer of yours, run it with `scripts/run.sh` or `scripts/web.sh` and put it behind an HTTPS proxy on this machine that only your own devices can reach: a browser gives a page the microphone only over HTTPS. Say the proxy is Tailscale Serve, on a tailnet only you are in, with this machine not shared:

1. With Tailscale running on both devices, `tailscale serve --bg 5173` serves the page at `https://<this-machine>.<tailnet>.ts.net`, and keeps serving it after a restart; `tailscale serve --https=443 off` stops it.
2. Set `WEB_ALLOWED_HOSTS` in `.env` to that name and restart the script. It takes exact names, comma-separated, each with a port only when the proxy uses one other than 443. The page then answers to them, and acts only for a page served from `https://` under them; unset, it answers only to `127.0.0.1` and `localhost`. `scripts/up.sh` doesn't pass it on.
3. The audio goes from the device to voice directly. Voice offers its private and loopback addresses by default, which include Tailscale's IPv6 address. When the device reaches this machine only on its Tailscale IPv4 address, which starts `100.`, set `VOICE_AUDIO_IPS` to `127.0.0.1` and that address, such as `127.0.0.1,100.101.102.103`: it replaces the default, and voice won't start on an address this machine doesn't have.

Never open the page to the internet, as Tailscale Funnel would: any device that reaches it holds the development product key's power, every permission and sessions on your account, and can read this checkout's files through the development server.

<details>
<summary>If you hear nothing, or you aren't heard</summary>

- "first sound" under a reply means the audio reached the browser: check the tab isn't muted, and check the computer's sound output.
- No "first sound" means the audio connection didn't open, or another tab took it. The web page goes on in text; press Start again.
- An earlier run still holding port 8080, 8091 or 5173 answers instead, or stops `scripts/up.sh` or `scripts/run.sh` from starting. Stop it (`lsof -nP -iTCP:8080 -sTCP:LISTEN` shows what holds a port) and start again.
- If what you say isn't heard: the web page shows "Listening" only once the browser has the microphone, so allow it when asked, and check the button doesn't say "Unmute". The log in the script's terminal shows "speech noticed" as you speak. A warning about hearing what you said means the speech-to-text service isn't answering (`docker compose ps stt`).

</details>

<a id="how-it-works"></a>
## How it works

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 480}}}%%
flowchart LR
    P[Product's server] <-- "product key: start, end<br/>signed webhook" --> G
    B[Browser: drop-in client] <-- "ticket: turns<br/>WebRTC audio" --> G[Go service: conversation, speech,<br/>user context, agents]
    G <--> STT["Speech-to-text<br/>Moonshine, Smart Turn<br/>STT_MODEL: tiny, small or medium"]
    G <--> TTS["Text-to-speech<br/>Kokoro<br/>KOKORO: unset (Docker) or mlx"]
    G <--> M["Model service<br/>MODEL_PROVIDER: claude-api, claude-subscription or fake<br/>model: in the agent file, else VOICE_MODEL"]
    G <--> DB[(PostgreSQL)]
```

A box's last lines name the settings that switch it, in `.env` or the agent file.

At voice-guide's centre is one Go service, scaled by running more copies. It has four modules:
- **Conversation** keeps sessions and their turns, in text.
- **Speech** runs the audio connection, hearing the user and speaking the agent.
- **User context** loads what an agent may know about the user, and saves what a session learned.
- **Agents** holds the published versions of each agent file.

Conversation and speech together are voice: the part of voice-guide that gives an agent a voice.

<a id="embedding"></a>
## Put an agent on a product

A product puts an agent on its page in two halves. Its server starts each session with the product key. Its page holds the conversation with the drop-in client. The page gets only the session's `id` and `ticket`, never the key. `examples/job-board/server.mjs` is a working server half. `api/openapi.yaml` describes every route and the webhook, in OpenAPI, so a product can generate its client types from it.

`scripts/product-key.sh`, `scripts/webhook.sh` and `scripts/workspace.sh`, below, need Go. They act on the database `scripts/run.sh` uses, not on `scripts/up.sh`'s. So start `scripts/run.sh` before using them: under `scripts/up.sh`, a key `scripts/product-key.sh` made is refused with `401`.

### Start a session from the product's server

The server sends its product key as a bearer credential. `scripts/product-key.sh create` prints a new key, the only time it's shown. On your machine, `VOICE_DEV_PRODUCT_KEY` in `.env` works too, under either `scripts/up.sh` or `scripts/run.sh`.

A key holds permissions, fixed when it's made. `run_sessions` lets it list agents and voices, start and end sessions and read past ones; `publish_agents` lets it publish the workspace's agents and read them back. `create` makes a key that runs sessions; `scripts/product-key.sh create --permissions publish_agents` makes one that only publishes, and `--permissions run_sessions,publish_agents` one that does both. Give the product's running server a `run_sessions` key alone, and its deploy step, which publishes agents with `PUT`, a `publish_agents` key, so a leaked server key can't change what an agent says. A key without the permission a route needs is refused with `403`. To change a key's permissions, make a new key and revoke the old one. `VOICE_DEV_PRODUCT_KEY` holds both. Below, `voice.example.com` stands for where voice-guide runs: http://127.0.0.1:8080 on your machine. Each `<...>` is a placeholder.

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

- `agent_id`: the `id` in the agent's file; this one is the mock interviewer. `GET /v1/agents`, with the same key, lists each agent's `id`, `name`, `description`, the `session_context` it needs and the `summary_documents` it may also take.
- `request_id`: a UUID the server makes for each start. Sending it again returns the same session, so a retry after a lost reply starts nothing new. A repeat must carry the same `agent_id` and `session_context`, or it is refused with `422` and the problem type `/v1/problems/request-reused`.
- `user`: the product's own stable ID for the user, not a name or an email address. It is at most 200 printable characters, on one line. The same ID is the same user every time, so the agent remembers them.
- `voice` and `speed` (optional): the voice the agent speaks in, such as `bf_emma`, and how fast, from `0.5` to `2` with `1` the voice's own pace. They override the agent file's, which override the server's. `GET /v1/voices` with the same key lists the voices on offer as `{"voices": [...]}`. A voice that isn't a language and a style (`af_heart`), or a speed out of range, is refused with `422` and the problem type `/v1/problems/voice-settings`; a voice not on the list, with `422` and `/v1/problems/unknown-voice`. A start naming a voice while the text-to-speech service can't be reached is refused with `503`; a start naming none never asks it. A repeat keeps the first start's voice and speed, which the reply names.
- `continues` (optional): the newest session of a conversation to continue, below.
- `session_context`: what the product already knows about the user, as named documents. It holds every name the agent's file lists under `session_context`, and any of those its summary lists under `documents`, each once and not empty; a name the file lists in neither is refused. A document listed only under the summary's `documents` never reaches the agent while it talks, only the summary's call at the end. The summary is told not to restate it, since the notes reach the agent's next session, but what the notes say of it can. Its documents hold at most 280,000 characters in all by default, about 100,000 tokens (`VOICE_SESSION_CONTEXT_MAX_CHARS`); more is refused with `413`.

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

The server hands its page `id` and `ticket`, and nothing else. A repeat whose session has ended also carries `ended_at`. A repeat past the ticket's four hours has no `ticket`. In either case, start a new session with a new `request_id`.

A user talks to an agent in one session at a time. A new start, with a new `request_id`, ends the user's live session with the same agent, as ending it would, and its summary starts at once; a page still holding it learns at its next turn. Sessions with other agents carry on. For an agent that `reads` its session summaries, the new session holds, word for word, what was said in the sessions whose summary isn't written yet, the newest 250,000 characters (`VOICE_CARRIED_MAX_CHARS`), so it picks up where the user left off.

To continue a conversation, start a session as above, adding the ID of the conversation's newest session:

```sh
curl https://voice.example.com/v1/sessions \
  -H "Authorization: Bearer <product key>" \
  -H "Content-Type: application/json" \
  -d '{
    "agent_id": "01a1de84-fbfc-7758-9af4-3ced6d8a90cc",
    "request_id": "<a new UUID for each start>",
    "user": "<your own ID for this user>",
    "session_context": [{ "name": "resume", "content": "<resume text>" }],
    "continues": "<the conversation's newest session ID>"
  }'
```

The new session is a start like any other, with the agent's newest version, the documents sent now and this start's voice and speed, and it carries the conversation's earlier turns, the newest 250,000 characters of them, for every agent. A live newest session is ended first, as any start ends one. The session to continue must be the same user's, with the same agent: an unknown session, another user's or another workspace's is refused with `404` and `/v1/problems/continues-unknown`, another agent's with `422` and `/v1/problems/continues-other-agent`. A session continued already is refused with `409` and `/v1/problems/continued-already`, whose `continued_by` names the session that continued it; read the list again and continue its newest. A repeat must name the same session to continue, or none.

An error comes as problem details (`application/problem+json`). Its `detail` says what to fix; a `500` has none. A `503` means send the same request again.

The server ends a session with `POST /v1/sessions/<session ID>/end` and the same key. It answers `200` with the session, now carrying `ended_at`, and answers the same to a repeat.

### Hold the conversation on the product's page

The page loads the drop-in client from voice-guide. The client defines the `<voice-guide-session>` element, and the page hands the element the session's `id` and `ticket`:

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

The element opens the audio, asks for the microphone, plays the agent and shows the transcript, with typing, Mute and End. When the session continues a conversation, it shows the earlier sessions' turns above the new ones. It reads them with the ticket, as the page may too:

```sh
curl https://voice.example.com/v1/sessions/<session ID>/conversation \
  -H "Authorization: Bearer <ticket>"
```

```json
{
  "sessions": [
    {
      "id": "<the conversation's first session ID>",
      "started_at": "<RFC 3339 time>",
      "ended_at": "<RFC 3339 time>",
      "turns": [{ "seq": 1, "words": "", "reply": "<the agent's greeting>", "cut": false }]
    },
    { "id": "<this session's ID>", "started_at": "<RFC 3339 time>", "ended_at": null, "turns": [] }
  ]
}
```

The sessions come oldest first, this one last, each with its finished turns as the user heard them, never a summary. The read answers only while the session is live.
- **Serve the page over https** (or on localhost): the browser offers the microphone nowhere else.
- **Call `join` from the user's own click.** Browsers play sound only after the user has interacted with the page.
- **Pass the ticket only through `join`**, never as an attribute, which session-replay scripts copy to their own servers.

<details>
<summary>The element's methods, events and styling</summary>

| | |
|---|---|
| Methods | `join({ session, ticket })` joins the session, letting any session before go without ending it, as removing the element does. `end()` ends it, as End does: it resolves once voice-guide has ended it, and rejects when End didn't reach voice-guide, which leaves it live |
| Attribute and properties | the `api` attribute, voice-guide's base URL, when the script came from somewhere else; the `session` property, the session it holds; the `screenInput` property, what the page's screen shows as a list of `{ name, content }` text blocks (names in lower-case letters, digits and `_`, at most 32, other than `instructions`, `transcript`, `screen` and `documents`), set whenever it changes: each block changed goes to the agent with the user's next turn, spoken or typed, or the agent's opening, at most 40,000 characters at once (`VOICE_SCREEN_INPUT_MAX_CHARS`), more refused, and a block left out is not sent again; the agent reads the newest block of each name, and earlier ones only as where they changed |
| Events | `voice-guide-ended`, once the session is over for the element: `detail.reason` is `ended`, `expired` (past the ticket's four hours) or `unusable`, with `detail.session`. `voice-guide-error` comes just before an `unusable` end, with `detail.message`, and voice-guide's `status` and problem `type` when it answered. `voice-guide-screen-refused`, with `detail.name` and `detail.message`, says a `screenInput` block can't be used, as over its limit; the session goes on without it, and over HTTP too until the block changes. `voice-guide-ready`, once, with `detail.session`, when the session can take the user's words: at the agent's greeting's first sound, for an agent that speaks first, or once voice-guide says so; at once without audio, or when the browser won't play the agent until the user presses; at most 30 s after the audio connection opens. Until then the status line says "Getting ready" and the microphone stays muted. A page may show its own loading screen until the event, and must take it down then, so the user can see the element's press to hear the agent |
| Styling | custom properties `--voice-guide-font`, `-color`, `-background`, `-border`, `-radius`, `-accent`, `-accent-text`, `-quiet-color`, `-height`; parts `frame`, `status`, `hear`, `transcript`, `message` (with `you` or `agent`, and `earlier` for the turns of the sessions this one continues), `divider` (the rule under those), `who`, `notes`, `note`, `form`, `input`, `send`, `mute`, `end`, styled with `voice-guide-session::part(send)` |

</details>

<a id="webhook"></a>
### Hear when a session ends

`scripts/webhook.sh set <URL>` sets the product's webhook. The first `set` prints the signing secret, the only time it's shown. A later `set` changes the URL and keeps the secret. `scripts/webhook.sh rotate` prints a new secret. The URL must be https, except on localhost or a loopback address, where http works too. Once a session ends and its summary is written, or has failed, voice-guide posts it there as JSON. Three headers come with it: `webhook-id`, `webhook-timestamp` (Unix seconds) and `webhook-signature`.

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

- The opening, the first turn when the agent speaks first, has empty `words`. `cut` says the user interrupted the reply.
- `summary_data` is null unless the agent's summary section has a `schema`; then it is an object in that shape, as the model wrote it, passed on as it is. Check its fields on your server. When the model's answer isn't an object of at most 64 KiB twice in a row, the data is dropped and the summary still comes.
- A body holds at most 256 KiB. A longer session leaves out its earliest turns, counted in `turns_left_out`, never the summary or its data.
- **Check the signature:** the HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<raw body>`, keyed with the bytes the base64 after `whsec_` decodes to, is the base64 after `v1,` in `webhook-signature`. This is the Standard Webhooks specification's scheme, so its libraries verify it; `verifyWebhook` in `examples/job-board/server.mjs` does it in Node, and also refuses a timestamp more than five minutes off.
- Answer with any 2xx within 15 s. A slower answer counts as none. Any other answer, or none, is sent again with the same `webhook-id` for about 15 hours, so drop an ID already handled.
- `410 Gone` stops deliveries until the URL is set again. That session, and any that end while deliveries are stopped, are never sent.

<a id="past-sessions"></a>
### Read past sessions

The server reads its users' sessions back with its key, whenever it wants them: for a history page, or to catch up on a session whose delivery it missed. Neither route takes a ticket, so a page can't read them.

```sh
curl "https://voice.example.com/v1/users/<your own ID for this user>/sessions?limit=20" \
  -H "Authorization: Bearer <product key>"
```

The reply lists the user's sessions, newest first, without their turns:

```json
{
  "sessions": [
    {
      "id": "<session ID>",
      "user": "<your own ID for this user>",
      "agent_id": "01a1de84-fbfc-7758-9af4-3ced6d8a90cc",
      "agent_version": 1,
      "agent_name": "Mock interviewer",
      "conversation": "<the conversation's first session ID>",
      "continues": "<the session this one continues, or null>",
      "continued_by": "<the session that continued this one, or null>",
      "started_at": "<RFC 3339 time>",
      "ended_at": "<RFC 3339 time, or null while the session is live>",
      "summary": "<the agent's summary, or null while live or when none was written>",
      "summary_status": "<pending, written or none; null while live>",
      "summary_data": "<the summary's data, as a delivery holds it, or null>"
    }
  ]
}
```

- The user is in the path: percent-encode the ID as one path segment (`encodeURIComponent` in JavaScript), since a raw `/`, `#`, `?` or `%` names something else. An ID a start would refuse is `400` here too. A user the product never started a session for has an empty list.
- A conversation is a session and the sessions that continued it, named by its first session's ID. To show each conversation once, skip sessions whose `continued_by` is set; the one left is the conversation's newest, the one to continue.
- `limit` is 1 to 100 (20 without it). For the next page, send `before=<the last session's ID>`; a page shorter than `limit` is the last.
- `agent_name` is the agent's name in the version the session ran on, so a session whose agent was deleted still says who it was with; a delivery doesn't carry it.
- `GET /v1/sessions/<session ID>` reads one session of the product's workspace with every turn, as a delivery's `data` holds it: the list's fields, `agent_name`, `conversation`, `continues` and `continued_by` among them, plus `turns` as the user heard them, and no `turns_left_out`, since the whole session comes back. A long session makes a long reply, about 220 KiB for two hours of talk. Another workspace's session is `404`.
- `summary_status` is `pending` from the end until the summary is written, some seconds, longer on a slow summary model; then `written`, or `none` when none will come: the agent asks for none, the user said nothing, or writing it failed. Read the session again while it is `pending`, waiting longer each time: when writing fails, it is tried again for about 15 minutes before the status turns `none`.
- A live session has `ended_at`, `summary` and `summary_status` null, and holds the turns finished so far.

### Delete a conversation

When a user deletes a conversation, the server deletes it with its key, naming the user and the conversation, the `conversation` of any of its sessions:

```sh
curl -X DELETE "https://voice.example.com/v1/users/<your own ID for this user>/conversations/<the conversation's first session ID>" \
  -H "Authorization: Bearer <product key>"
```

It answers `204` with no body. Every session of the conversation is marked deleted and nothing is removed, so tell users a deleted conversation is kept, out of sight. From then on the list leaves its sessions out, reading one is `404`, continuing it is `404` of type `/v1/problems/continues-unknown`, the agent's later sessions carry none of its turns and load none of its summaries, and no summary is written for it. A live session of it ends: its next turn or audio connection is refused as ended. No delivery of it is posted after the delete, though one being posted as it lands may still arrive. Deleting it again is `204` too, so a retry is safe. A conversation that doesn't exist, another user's, or one named by a later session's ID is `404`; a user ID a start would refuse is `400`; `503` means the database couldn't be reached, so send it again.

### Publish an agent

A key holding `publish_agents` publishes one of the workspace's agents from its file. The file's `id` must be the one in the path:

```sh
curl -X PUT https://voice.example.com/v1/agents/01a1de84-fbfc-7758-9af4-3ced6d8a90cc \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: text/markdown' \
  --data-binary @agents/mock-interviewer.md
```

Send the file with `--data-binary`, never `-d`, which strips its newlines. `201` means the file is a new version and `200` that it is the newest already, so nothing was saved; treat both as success. The answer is the version as [reading an agent](#read-an-agent) gives it, plus `voice_checked`: `true` when the agent's voice was checked or it names none, `false` when the text-to-speech service couldn't be asked whether it has the voice (the agent was published all the same).

Problems are problem details documents:
- `415`: the `Content-Type` isn't `text/markdown`.
- `413`: the file is over 256 KiB.
- `422`: the file is empty, isn't UTF-8, breaks a rule of the agent file (the detail says which), or has an `id` other than the path's; of type `/v1/problems/unknown-voice` when the text-to-speech service doesn't offer the voice.
- `409`: another workspace uses that ID. Pick a new one: a file copied from someone else's keeps their ID.
- `403`: the key lacks `publish_agents`. `503`: the database couldn't be reached; send it again.

<a id="read-an-agent"></a>
### Read an agent

A key holding `publish_agents` reads one of the workspace's agents at its newest version:

```sh
curl https://voice.example.com/v1/agents/01a1de84-fbfc-7758-9af4-3ced6d8a90cc \
  -H "Authorization: Bearer <product key with publish_agents>"
```

It answers with the agent as its file wrote it, under the settings block's names: `id`, `name`, `description`, `reads`, `session_context`, `summary`, `opens`, `model`, `voice`, `speed` and `persona`, plus `version`, its number, and `published_at`, in UTC. `summary` is the mapping form, `{"instruction", "model", "schema", "documents"}`, even when the file wrote the instruction alone, and `opens` is `"agent"` or `"user"`. A setting the file leaves out is `null` (`summary`, `model`, `voice`, `speed`, and `model` and `schema` within `summary`), so the server's own applies; a list it leaves out is `[]`, and a missing `description` is `""`. Another workspace's agent, or one never published, is `404`; a key without `publish_agents` is `403`.

### Delete an agent

A key holding `publish_agents` deletes one of the workspace's agents:

```sh
curl -X DELETE https://voice.example.com/v1/agents/01a1de84-fbfc-7758-9af4-3ced6d8a90cc \
  -H "Authorization: Bearer <product key with publish_agents>"
```

It answers `204` with no body. The agent is marked deleted and nothing is removed: the agent list leaves it out, reading it is `404`, and starting or continuing a session with it is `404`, no such agent. A session already live with it runs to its end, and the user's past sessions with it are listed and read as before. Deleting it again is `204` too, changing nothing, so a retry is safe. Publishing its file again makes it active, with no new version when the file is unchanged; while the file stays in a folder the publish script reads, the next publish brings the agent back. Another workspace's agent, or one never published, is `404`; a key without `publish_agents` is `403`; `503` means the database couldn't be reached, so send it again.

<a id="new-workspace"></a>
### One workspace for each product

Each product gets its own workspace, so its agents, product keys and webhook are its own. `scripts/workspace.sh create <name>` adds one and prints its ID and its first product key, the only time the key is shown. The other scripts act on the workspace in `VOICE_WORKSPACE_ID`, so give them its ID. The product's agent files live in a folder of their own, outside `agents/`, each with its own ID, since an agent's ID is unique across workspaces: `VOICE_AGENTS_DIR=<the product's agents folder> VOICE_WORKSPACE_ID=<ID> scripts/publish.sh` publishes them to it. And `scripts/product-key.sh` and `scripts/webhook.sh` take the same variable. Start `scripts/run.sh` first, as for the scripts above.

<a id="embedded"></a>
## Try it embedded

`examples/job-board/` is the test embedding: a small job board with its own server that puts the mock interviewer on its page through the drop-in client, the way a real product would. Unlike the web page, it also checks the webhook a product receives when a session ends.

### Run it

The test embedding runs beside `scripts/run.sh`, not `scripts/up.sh`. So it needs what [Faster text-to-speech on an Apple silicon Mac](#faster) lists: Docker, Go, Node and OpenSSL. `scripts/webhook.sh` runs with Go, and `scripts/demo.sh` runs the job board's server with Node. You also add one line to `.env` by hand.

1. Start voice-guide with `scripts/run.sh` and leave it running.
2. In another terminal, set the [webhook](#webhook), the address where voice-guide tells the test embedding that a session has ended. The first `set` prints the webhook's signing secret, only once. If the workspace has a webhook already, `set` keeps its secret, and `scripts/webhook.sh rotate` prints a new one:

   ```sh
   scripts/webhook.sh set http://127.0.0.1:5190/webhook
   ```

3. Open `.env` in an editor and add the line `JOB_BOARD_WEBHOOK_SECRET=whsec_...` with that secret.
4. Serve the test embedding and open http://127.0.0.1:5190:

   ```sh
   scripts/demo.sh
   ```

### Use your own data

The test embedding uses the same resume and user as the web page: see [Use your own interviewer and resume](#your-own-data). Restart `scripts/demo.sh` after changing them.

### What it tests

The test embedding exercises the contract between a product and voice-guide, end to end:

1. **The key stays on the product's server.** The test embedding's server holds the product key and starts the session. The page receives only the session's ID and its ticket.
2. **The product sends what it already knows.** The server names the user by its own ID and sends their resume. voice-guide checks the resume against what the agent's file asks for, and the interviewer asks about it.
3. **A ticket works for one session.** It stops when the session ends, or after four hours.
4. **The embedding is a few lines.** The page loads the drop-in client from voice-guide and hands its element the session and ticket.
5. **The agent opens the conversation.** The microphone stays muted until the greeting starts, so a "hello" into the silence can't cut it off. From then on, the user can interrupt.
6. **The conversation is spoken.** You speak, pause, and the interviewer answers out loud; the transcript follows the newest line.
7. **The product hears the end.** When the session ends, voice-guide posts the transcript and the summary to the test embedding's webhook, signed, and the page shows the interview feedback.

It doesn't test accounts, since every visitor is the same user; a real product names its logged-in user. Nor does it test a hosted deployment.

<a id="faster"></a>
## Faster text-to-speech on an Apple silicon Mac

`scripts/run.sh` runs the Go service, the model service and the web page on the Mac itself, with the database and speech-to-text in Docker. It's the path for developing voice-guide, and the way to faster text-to-speech: Kokoro on the Mac's GPU through Apple's MLX. It keeps a database of its own, apart from `scripts/up.sh`'s, and uses the same ports, so stop `scripts/up.sh` first.

What you need installed, besides Docker:
- [Go](https://go.dev/dl/), the version in `go.mod`, which builds the Go service (`go version`).
- Node 26, the version in `.node-version`, for the model service and the web page (`node --version`).
- OpenSSL, which makes the local signing keys (`openssl version`; macOS has it).
- For faster text-to-speech: an Apple silicon Mac (M1 or later) on macOS 14 or later, and [uv](https://docs.astral.sh/uv/) (`brew install uv`, or without Homebrew `curl -LsSf https://astral.sh/uv/install.sh | sh`).

Start it with one of these:

Any Mac:

```sh
scripts/run.sh
```

Apple silicon Mac, faster text-to-speech:

```sh
KOKORO=mlx scripts/run.sh
```

The first run asks for the Claude API key as `scripts/up.sh` does, unless `.env` has one already. It takes a few minutes. It's ready when it logs `ready: open http://127.0.0.1:5173`. Stop it with Ctrl-C in the same terminal.

`KOKORO=mlx` on the command line lasts one run, unless that run creates `.env`, as [Choose your setup](#setup) explains. To keep the faster text-to-speech, add the line `KOKORO=mlx` to `.env`. Remove it to go back to Kokoro in Docker.

<a id="setup"></a>
## Choose your setup

Two ways to start:
- `scripts/up.sh` ([Quickstart](#quickstart)): everything in Docker. Replies from `claude-api` or `fake`; text-to-speech from Kokoro in Docker.
- `scripts/run.sh` ([Faster text-to-speech on an Apple silicon Mac](#faster)): every option below, `claude-subscription` and `mlx` included.

Two settings decide where the replies come from and where text-to-speech runs. Times were measured on an Apple M3 Pro.

Where replies come from, `MODEL_PROVIDER`:
- `claude-api` (default): Claude through its API, billed to your `ANTHROPIC_API_KEY`, about a fifth of a cent a turn on Sonnet 5.5. The fastest: its first words come in about 0.7 s.
- `claude-subscription`: Claude Code signed in on this Mac, so replies count against your Claude subscription and need no key. About 1.6 s, varying by the hour.
- `fake`: no Claude; every reply, the greeting included, is the same set line. Free, for trying everything else; Enter at the key prompt picks it.

Where text-to-speech runs, `KOKORO`:
- `mlx` (recommended on Apple silicon): Kokoro on this Mac's GPU through Apple's MLX. Needs uv; 0.9 GB the first time, in `~/Library/Caches/voice-guide/`, and about 0.7 GB of memory. First audio in about 0.5 s.
- unset (any Mac): Kokoro in Docker, on the CPU. Needs nothing more; 4.5 GB the first time. First audio in about 1.2 s.

The model is the one the agent file names with `model:` (the mock interviewer names `claude-sonnet-5-5`), else `VOICE_MODEL`.

End to end, a reply starts about 1.6 s after you stop talking with the API and `mlx` on Sonnet 5.5 (1.4 s on Haiku 5.5), and about 2.6 s with the subscription and Docker.

The run of `scripts/up.sh` or `scripts/run.sh` that creates `.env`, usually the first, saves `ANTHROPIC_API_KEY`, `KOKORO` and `MODEL_PROVIDER` given or exported in your shell into it. Later runs use a setting given in the shell for that run only. To change a setting for good, edit `.env` and restart the script. A key exported in your shell wins over the one in `.env`, and the scripts say so when they differ.

<a id="tune"></a>
## Tune it

Everything runs on defaults, some measured and some round guesses. Change any of them in `.env` (a value on the command line wins), then restart `scripts/up.sh` or `scripts/run.sh`:

| Setting | Default | What it changes |
|---|---|---|
| `VOICE_MODEL` | `claude-sonnet-5-5` | The model that answers for agents whose file names none |
| `MODEL_PROVIDER` | `claude-api` | Where replies come from: see [Choose your setup](#setup) |
| `KOKORO` | unset | Where text-to-speech runs: unset (Docker) or `mlx`; see [Choose your setup](#setup) |
| `VOICE_TTS_VOICE` | `af_heart` | Kokoro's voice for sessions that name none, at its own pace |
| `STT_MODEL` | `small` | Speech-to-text's model size: `tiny`, `small` or `medium` |
| `VOICE_PAUSE` | 0.2 s | How long a pause in your speech before voice-guide checks whether you've finished |
| `VOICE_MAX_WAIT` | 3 s | How long voice-guide waits for more when that check says you haven't finished |
| `VOICE_INTERRUPT_SPEECH` | 0.2 s | How long you must speak over the agent before it stops |
| `VOICE_SPEECH_THRESHOLD` | 0.5 | How sure speech detection must be that a sound is speech |
| `VOICE_MAX_SPEECH` | 2 min | The longest one turn of speech |
| `VOICE_TURN_TIMEOUT` | 20 s | The longest a reply may take |
| `VOICE_SESSION_IDLE` | 5 min | How long a session sits with no turn, speech or screen change before it ends |

These settings take effect only with `scripts/run.sh`, which passes `.env` on to voice and the model service. `scripts/up.sh` passes none of them: it gives the model service only `MODEL_PROVIDER` and `ANTHROPIC_API_KEY`, and fixes its address and port.

| Setting | Default | What it changes |
|---|---|---|
| `VOICE_USER_CONTEXT_MAX_CHARS` | 20,000 | The most characters of what voice-guide learned about a user (past session summaries) loaded into a session, about 5,000 tokens; whole items only, the newest first |
| `MODEL_HOST` | `127.0.0.1` | The address the model service listens on; an IP address, this machine only unless set |
| `MODEL_PORT` | 8091 | The port the model service listens on, 1 to 65,535 |
| `MODEL_REPLY_TIMEOUT_MS` | 15,000 | The longest one reply may run, 1,000 to 600,000 |
| `MODEL_BACKGROUND_REPLY_TIMEOUT_MS` | 120,000 | The longest an ask outside any session, such as a session's summary, may run, 1,000 to 600,000 |
| `MODEL_MAX_CONCURRENT_REPLIES` | 4 | Replies in progress at once, 2 to 64; more are refused. Asks outside any session take at most one of them, so live turns keep the rest |
| `MODEL_MAX_BODY_BYTES` | 4,194,304 | The largest request body in bytes, 1,024 to 16,777,216; a larger one is refused as too large |
| `MODEL_MAX_TOKENS` | 1,024 | With `MODEL_PROVIDER=claude-api`, the longest reply in tokens, 1 to 8,192; a live reply whose model can't turn thinking off gets 4,000 more for its thinking |
| `MODEL_EFFORT` | unset | With `MODEL_PROVIDER=claude-api` or `claude-subscription`, the effort every live reply asks for, `low`, `medium` or `high`, or `default` for each model's own, in place of the one each model's row sets (`low` for each); for the performance test |
| `MODEL_MAX_SESSION_PROCESSES` | 4 | With `MODEL_PROVIDER=claude-subscription`, the session processes kept between turns, 0 to 64; 0 keeps none |
| `MODEL_SESSION_PROCESS_IDLE_MS` | 300,000 | With `MODEL_PROVIDER=claude-subscription`, how long an unused session process is kept, 1,000 to 3,600,000 |
| `MODEL_FAKE_FIRST_TEXT_MS` | 800 | With `MODEL_PROVIDER=fake`, the wait before a reply's first text, 0 to 60,000 |
| `MODEL_FAKE_CHARS_PER_SECOND` | 200 | With `MODEL_PROVIDER=fake`, how fast a reply's text arrives, 1 to 100,000 |
| `MODEL_FAKE_REPLIES` | none | With `MODEL_PROVIDER=fake`, a JSON file holding a list of replies, each reply taking the next in order and starting over after the last; unset, every reply is the same |

The agent itself is tuned in its file, `agents/mock-interviewer.md`. A settings block comes first:
- `id`, `name` and `description`: which agent it is; a product's server names it by `id` when it starts a session;
- `opens`: who speaks first, `agent` or `user`;
- `reads`: what the agent may know about the user from earlier sessions: `[session_summary]` for its own summaries of them, or left out;
- `session_context`: the documents the product must send at the start, by name;
- `summary`: how the agent sums up a session for next time, as a string, or as a mapping that adds its own model and a schema (below);
- `model`: the model that answers its turns, and writes its summary unless the summary names its own, the server's `VOICE_MODEL` unless set;
- `voice` and `speed`: the voice its replies are spoken in, and how fast, `0.5` to `2`, the server's own unless set. Publishing refuses a voice the text-to-speech service doesn't list, when it can ask; when it can't, it publishes with a warning.

The summary's mapping form holds the `instruction`, and optionally the `model` that writes the summary and a `schema`: a JSON Schema of your own, written as YAML, whose top level is `type: object`, and every part of it with a `type`, or `anyOf`, `enum` and the like, for a structured part of the summary; and the `documents` the summary reads, by name: one also under `session_context` reaches the agent too, one only here only the summary. An agent that should steer toward what the schema asks says so in its persona. For example, a score from 1 to 100 for each area, with a reason, judged against a document of the answers the session should have covered, which the agent never sees:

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

When a session ends, the summary's one call writes the text and the data; the data reaches the product as the session's `summary_data` ([the delivery](#webhook), [past sessions](#past-sessions)). On the Claude API, bounds such as `minimum` and `maximum` guide the model without holding it to them, so check them on your server.

The persona follows it, in plain prose. `scripts/up.sh` and `scripts/run.sh` publish a changed file as a new version when they start; sessions already running keep the version they started with.

<a id="development"></a>
## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) covers setting up for development, the checks (`scripts/check.sh` runs every check CI runs), the commands and where everything lives. [ARCHITECTURE.md](ARCHITECTURE.md) explains how voice-guide works, in plain words, and `docs/reference/` holds the complete design and standards.

## Licence

Licensed under the Apache License 2.0 ([LICENSE](LICENSE)). Copyright 2026 Mika Clements.
