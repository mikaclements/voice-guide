// Command voice runs the voice service: it wires the conversation, speech, usercontext
// and agents modules together. Only programs in cmd/ wire modules.
// Settings come from the environment; scripts/run.sh sets them for local development.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
	"uuid"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/mikaclements/voice-guide/internal/agents"
	agentshttp "github.com/mikaclements/voice-guide/internal/agents/http"
	agentsstore "github.com/mikaclements/voice-guide/internal/agents/store/postgres"
	"github.com/mikaclements/voice-guide/internal/api"
	"github.com/mikaclements/voice-guide/internal/conversation"
	conversationhttp "github.com/mikaclements/voice-guide/internal/conversation/http"
	modelhttp "github.com/mikaclements/voice-guide/internal/conversation/model/http"
	conversationstore "github.com/mikaclements/voice-guide/internal/conversation/store/postgres"
	webhookhttp "github.com/mikaclements/voice-guide/internal/conversation/webhook/http"
	"github.com/mikaclements/voice-guide/internal/jobs"
	jobstore "github.com/mikaclements/voice-guide/internal/jobs/store/postgres"
	"github.com/mikaclements/voice-guide/internal/productkey"
	productkeystore "github.com/mikaclements/voice-guide/internal/productkey/store/postgres"
	"github.com/mikaclements/voice-guide/internal/speech"
	detectionfake "github.com/mikaclements/voice-guide/internal/speech/detection/fake"
	"github.com/mikaclements/voice-guide/internal/speech/detection/silero"
	speechhttp "github.com/mikaclements/voice-guide/internal/speech/http"
	webrtctransport "github.com/mikaclements/voice-guide/internal/speech/transport/webrtc"
	ttsfake "github.com/mikaclements/voice-guide/internal/speech/tts/fake"
	"github.com/mikaclements/voice-guide/internal/speech/tts/kokoro"
	"github.com/mikaclements/voice-guide/internal/usercontext"
	usercontextstore "github.com/mikaclements/voice-guide/internal/usercontext/store/postgres"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	if err := run(context.Background(), os.Getenv, log); err != nil {
		log.Error("voice stopped", "err", err)
		os.Exit(1)
	}
}

// defaultContextLimit is about 5,000 tokens of English: room for past session summaries in user
// context.
const defaultContextLimit = 20_000

// defaultSessionContextLimit is about 100,000 tokens of Markdown at 2.8 characters a token; it
// leaves room for the conversation and the reply.
const defaultSessionContextLimit = 280_000

// defaultCarriedLimit carries a long conversation whole, about 90,000 tokens: cut shorter, models
// answered wrongly about earlier turns instead of saying they didn't know.
const defaultCarriedLimit = 250_000

// defaultScreenInputLimit is about 10,000 tokens of English: room for a whiteboard or document
// turned into text. The newest block of each name is read fresh every turn, so the limit bounds
// the added delay to the first word. A round guess.
const defaultScreenInputLimit = 40_000

// defaultWordsLimit is about 700 words of English in one turn: room for a long answer, while one
// pasted document can't make a turn slow or costly.
const defaultWordsLimit = 4_000

// defaultMaxAudio bounds the audio connections one server holds. A connection that never connects
// costs about 225 KB and 24 goroutines until it times out, so 100 caps what one ticket holder can
// open; it is above the sessions one server's text-to-speech can voice.
const defaultMaxAudio = 100

// defaultTurnTimeout is the longest a turn runs unless set. A whole reply takes about 2.5 s, so
// 20 s means something is wrong; it also bounds how long a crashed server's turn holds its session.
const defaultTurnTimeout = 20 * time.Second

// defaultSessionIdle is how long a session goes with no turn and no speech before it ends: long
// enough for someone to stop and think, short enough that a closed tab's session is soon
// summarised. A starting value.
const defaultSessionIdle = 5 * time.Minute

// sessionSweep is how often each instance ends idle sessions. A round guess.
const sessionSweep = time.Minute

// sweepTimeout bounds one sweep, which touches only idle sessions and answers in milliseconds,
// so a stalled database holds the sweeper no longer than until the next. A round guess.
const sweepTimeout = 10 * time.Second

// jobSettings say how each instance runs summaries, which wait on the model service's one place
// for background asks:
//   - Workers 1: more would only wait on that place;
//   - Poll 1 s: a summary is wanted within seconds of the session's end;
//   - Timeout 4.5 min: two asks of up to 2 min each, plus 30 s to read and save;
//   - Lease 5 min: 30 s past the timeout, so a running job is never taken by another;
//   - Attempts 5, FirstWait 10 s, four times longer each time: about 14 minutes in all, past a
//     model service restart or short outage; a round guess;
//   - KeepDone 7 days: long enough to look into a week of jobs; a round guess;
//   - BusyWait 5 s (5 to 10 s with jitter): about a summary's own time, so the place has likely
//     freed; a round guess.
var jobSettings = jobs.Settings{
	Workers: 1, Poll: time.Second, Timeout: 270 * time.Second, Lease: 5 * time.Minute,
	Attempts: 5, FirstWait: 10 * time.Second, KeepDone: 7 * 24 * time.Hour, BusyWait: 5 * time.Second,
}

// deliverySettings say how each instance runs deliveries to products' servers, on a runner of
// their own, so a slow server never holds up a summary. Otherwise as jobSettings, but Timeout is
// 30 s, twice a delivery's 15 s deadline, and Lease 1 min:
//   - Workers 4: a delivery waits on another server, so several run at once; a round guess;
//   - Attempts 8: the last try comes about 15 hours after the first, past an outage lasting most
//     of a day; a round guess.
var deliverySettings = jobs.Settings{
	Workers: 4, Poll: time.Second, Timeout: 30 * time.Second, Lease: time.Minute,
	Attempts: 8, FirstWait: 10 * time.Second, KeepDone: 7 * 24 * time.Hour, BusyWait: 5 * time.Second,
}

// pruneSweep is how often each instance deletes old jobs done: hourly, since a job done is kept for
// days and the delete reads an index of jobs done. A round guess.
const pruneSweep = time.Hour

// defaultModel answers turns unless VOICE_MODEL names another: Sonnet 5.5 reached its first words
// sooner than Haiku 5.5 when both were measured through the subscription route.
const defaultModel = "claude-sonnet-5-5"

// defaultModelURL is the model service's default port on this machine. It uses the address, not
// localhost, which is tried as ::1 first, where another process could answer.
const defaultModelURL = "http://127.0.0.1:8091"

// defaultTTSURL is Kokoro-FastAPI's own port on this machine, where compose publishes it.
const defaultTTSURL = "http://127.0.0.1:8880"

// The speech-to-text service's port on this machine, where compose publishes it, which serves
// both the realtime transcription API and the end-of-turn check; by address, as above.
const (
	defaultSTTURL       = "ws://127.0.0.1:8092"
	defaultTurnCheckURL = "http://127.0.0.1:8092"
)

// defaultSpeed is a voice's own pace, which Kokoro's speed field names 1.
const defaultSpeed = 1.0

// defaultVoice speaks replies of sessions whose start and agent name no voice: af_heart, the
// voice Kokoro's timings were measured in.
const defaultVoice = "af_heart"

// defaultSpeechThreshold is the probability from which a frame counts as speech: 0.5, the model's
// own default threshold. A starting value, tuned from measured sessions.
const defaultSpeechThreshold = 0.5

// defaultPause is how long the user is quiet before speech asks whether they have finished: 0.2 s,
// about the gap people leave before taking their turn, so the end-of-turn check, not the wait,
// sets how soon the agent answers. A starting value.
const defaultPause = 200 * time.Millisecond

// defaultMaxWait is how long the user may stay quiet before their turn is taken anyway. Shorter
// cuts off people stopping to think; longer leaves a finished user waiting when the check
// misjudges. A starting value.
const defaultMaxWait = 3 * time.Second

// defaultInterruptSpeech is how much of the user's speech over the agent interrupts: 0.2 s, so a
// single "Wait." stops the agent and a click or a breath doesn't. A starting value.
const defaultInterruptSpeech = 200 * time.Millisecond

// defaultMaxSpeech is the most audio one turn's speech may run to before it is taken with what was
// heard: the most the speech-to-text service holds in one utterance. It stops speech that never
// pauses, such as a television left on, from running on.
const defaultMaxSpeech = 2 * time.Minute

// mostSpeech is the most VOICE_MAX_SPEECH may be: past the speech-to-text service's utterance
// limit, it would drop the utterance and the turn would be lost.
const mostSpeech = 2 * time.Minute

// defaultClientDir is where the drop-in client's build writes it, from the repository's root, where
// scripts/run.sh starts voice.
const defaultClientDir = "web/dist-client"

// startupCheck bounds the database read before serving; the driver has no connect timeout, so an
// unreachable host would hang the start. A round guess.
const startupCheck = 10 * time.Second

func run(ctx context.Context, getenv func(string) string, log *slog.Logger) error {
	cfg, err := loadConfig(getenv)
	if err != nil {
		return err
	}
	pool, err := pgxpool.New(ctx, cfg.databaseURL)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer pool.Close()
	catalog := agents.NewCatalog(agentsstore.New(pool))
	// Read once before serving, so an unreachable database stops the start instead of the first request.
	checkCtx, cancelCheck := context.WithTimeout(ctx, startupCheck)
	offered, err := catalog.Available(checkCtx, cfg.workspace)
	cancelCheck()
	if err != nil {
		return fmt.Errorf("read the workspace's agents: %w", err)
	}

	userContext := usercontext.NewService(usercontextstore.New(pool))
	sessions, turns := conversationstore.NewSessions(pool), conversationstore.NewTurns(pool)
	tts, voices := newTextToSpeech(cfg)
	svc := newConversation(catalog, sessions, turns, modelhttp.New(cfg.modelURL), userContext, cfg, voices)
	deliveries := conversation.NewDeliveries(sessions, turns, conversationstore.NewWebhooks(pool), userContext, webhookhttp.New(webhookhttp.Deadline))
	transport, err := webrtctransport.New(cfg.audio, speech.MessageLimit(svc.TurnLimit()), log)
	if err != nil {
		return fmt.Errorf("audio transport: %w", err)
	}
	// Deferred before speech's own close, so it runs after: the port goes once every connection on it
	// has ended.
	defer transport.Close()
	var detection speech.SpeechDetection = detectionfake.Detection{}
	if cfg.detection == "silero" {
		if detection, err = silero.New(); err != nil {
			return fmt.Errorf("speech detection: %w", err)
		}
	}
	runners, err := jobRunners(jobstore.New(pool), jobSettings, deliverySettings, svc, deliveries, log)
	if err != nil {
		return err
	}
	// Each is waited for on stop, so none runs past voice; a job in hand is let go to run again.
	sweepCtx, stopSweep := context.WithCancel(ctx)
	var sweeper sync.WaitGroup
	sweeper.Go(func() { sweep(sweepCtx, sessionSweep, "idle sessions ended", svc.EndIdle, log) })
	for _, r := range runners {
		sweeper.Go(func() { r.Run(sweepCtx) })
	}
	for _, r := range runners { // each deletes its own kinds' jobs done
		sweeper.Go(func() { sweep(sweepCtx, pruneSweep, "old jobs deleted", r.Prune, log) })
	}
	defer sweeper.Wait()
	defer stopSweep()
	audio := speech.NewService(svc, transport, tts, detection, cfg.stt, cfg.endOfTurn, speech.Settings{MaxConnections: cfg.maxAudio, TextToSpeech: cfg.tts, Listening: cfg.listening}, log)
	// Waits, once the server has stopped taking requests, for every connection to end, so none is
	// set up after it.
	defer audio.Close()
	routes := api.NewRouter(cfg.key, productkey.NewKeys(productkeystore.New(pool)), time.Now, log)
	registerRoutes(routes, svc, audio, catalog, newPublisher(cfg, agentsstore.New(pool), voices), cfg.clientDir)
	// Round guesses that only bound misbehaving clients; each route replaces the write timeout with
	// its own deadline. The idle timeout of 2 minutes covers a pause between typed turns.
	srv := &http.Server{
		Handler:           routes,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	// Audio connections stop with the HTTP server, not after its grace period, so none takes a
	// turn while the server stops; the deferred Close above waits for them to finish.
	srv.RegisterOnShutdown(audio.Close)
	// Bind before announcing, so a port already in use fails here, not after "listening".
	ln, err := net.Listen("tcp", cfg.addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", cfg.addr, err)
	}

	ctx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()
	log.Info("voice listening", "addr", ln.Addr().String(), "agents", len(offered))
	if err := serve(ctx, srv, ln, shutdownGrace); err != nil {
		return err
	}
	log.Info("voice stopped cleanly")
	return nil
}

// registerRoutes puts every module's routes on the router. Kept apart from run so a test can wire
// the router as run does, and learn what the service serves.
func registerRoutes(routes *api.Router, svc *conversation.Service, audio *speech.Service, catalog *agents.Catalog, publisher *agents.Publisher, clientDir string) {
	conversationhttp.Register(routes, svc)
	speechhttp.Register(routes, audio)
	agentshttp.Register(routes, catalog, publisher)
	routes.ServeClient(clientDir)
}

// newPublisher returns the checked publish the API's route calls. With the fake text-to-speech it
// has no voice list, as in cmd/publish, so both accept and refuse the same files.
func newPublisher(cfg config, store agents.Versions, voices conversation.VoiceList) *agents.Publisher {
	if cfg.tts == "fake" {
		voices = nil
	}
	return agents.NewPublisher(store, usercontext.Kinds(), voices)
}

// newTextToSpeech returns what speaks replies and, from the same service, the list of voices a
// session may be started with: speech's core never asks for the list, so it is the adapter's own
// method, handed to conversation as its port.
func newTextToSpeech(cfg config) (speech.TextToSpeech, conversation.VoiceList) {
	if cfg.tts == "fake" {
		return ttsfake.TextToSpeech{}, ttsfake.TextToSpeech{}
	}
	k := kokoro.New(cfg.ttsURL, kokoro.Options{FirstAudio: cfg.firstAudio})
	return k, k
}

// newConversation returns the conversation service, checking the voice a start names against
// voices. Kept apart from run so a test can build it as run does: a service built without the
// list refuses every start that names a voice.
func newConversation(catalog *agents.Catalog, sessions conversation.Sessions, turns conversation.Turns, model conversation.Model, userContext *usercontext.Service, cfg config, voices conversation.VoiceList) *conversation.Service {
	return conversation.NewService(catalog, sessions, turns, model, userContext, cfg.settings, conversation.WithVoices(voices))
}

// summaryJob runs a session's summary job. When the model service has no free place for it, the
// job waits and tries again, and the wait does not use up one of its runs.
func summaryJob(svc *conversation.Service) func(context.Context, uuid.UUID, uuid.UUID, conversation.SummaryArgs) error {
	return func(ctx context.Context, workspace, user uuid.UUID, args conversation.SummaryArgs) error {
		err := svc.Summarize(ctx, workspace, user, args)
		if errors.Is(err, conversation.ErrModelBusy) {
			return jobs.Busy(err)
		}
		return err
	}
}

// jobRunners returns this instance's job runners over store, each claiming only the kinds it has
// handlers for: one for summaries and their settling, one for deliveries, so neither waits behind
// the other.
func jobRunners(store jobs.Store, summaries, deliveries jobs.Settings, svc *conversation.Service, d *conversation.Deliveries, log *slog.Logger) ([]*jobs.Runner, error) {
	summary, err := jobs.NewRunner(store, summaries, log)
	if err != nil {
		return nil, fmt.Errorf("the summaries' runner: %w", err)
	}
	jobs.Handle(summary, conversation.SummaryJob, summaryJob(svc))
	jobs.Handle(summary, conversation.SummarySettleJob, svc.SettleSummary)
	delivery, err := jobs.NewRunner(store, deliveries, log)
	if err != nil {
		return nil, fmt.Errorf("the deliveries' runner: %w", err)
	}
	jobs.Handle(delivery, conversation.DeliveryJob, deliveryJob(d))
	return []*jobs.Runner{summary, delivery}, nil
}

// deliveryJob runs a session's delivery to its workspace's webhook. A stopped webhook, or a URL
// that no longer meets the rule, fails at once: retrying changes nothing until the URL is set again.
func deliveryJob(deliveries *conversation.Deliveries) func(context.Context, uuid.UUID, uuid.UUID, conversation.DeliveryArgs) error {
	return func(ctx context.Context, workspace, user uuid.UUID, args conversation.DeliveryArgs) error {
		err := deliveries.Deliver(ctx, workspace, user, args)
		if errors.Is(err, conversation.ErrWebhookStopped) || errors.Is(err, conversation.ErrWebhookURL) {
			return jobs.Permanent(err)
		}
		return err
	}
}

// sweep runs do at once, then every interval until ctx is done, logging how many rows it changed
// as done. A failed sweep is logged and the next tries again.
func sweep(ctx context.Context, every time.Duration, done string, do func(context.Context) (int, error), log *slog.Logger) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	for first := true; ; first = false {
		if !first {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
		}
		once, cancel := context.WithTimeout(ctx, sweepTimeout)
		n, err := do(once)
		cancel()
		switch {
		case err != nil && ctx.Err() == nil:
			log.Warn("sweep failed", "sweep", done, "err", err)
		case n > 0:
			log.Info(done, "count", n)
		}
	}
}

// shutdownGrace bounds the wait, once voice stops, for cancelled requests to finish; a cancelled
// turn takes a few seconds to save how it ended.
const shutdownGrace = 10 * time.Second

// serve answers requests on ln until ctx is done, then stops: no new requests, those in flight
// cancelled, and a wait up to grace. A turn can stream far longer than that, so it is ended and
// saved lost, as when its caller goes away.
func serve(ctx context.Context, srv *http.Server, ln net.Listener, grace time.Duration) error {
	requests, cancelRequests := context.WithCancel(context.Background())
	defer cancelRequests()
	srv.BaseContext = func(net.Listener) context.Context { return requests }
	srv.RegisterOnShutdown(cancelRequests) // run once the listener is closed
	served := make(chan error, 1)
	go func() { served <- srv.Serve(ln) }()

	select {
	case err := <-served:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), grace)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil {
		return fmt.Errorf("shut down: %w", err)
	}
	if err := <-served; !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("serve: %w", err)
	}
	return nil
}
