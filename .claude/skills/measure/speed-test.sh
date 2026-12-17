#!/usr/bin/env bash
# The speed test (speed-test.mts): Haiku, Sonnet and Opus at each prompt size and effort, several
# conversations per setup, the setups taking turns; writes a new results file under docs/measurements/.
# Starts its own database; a fake model service on MODEL_PORT (18190 unless set) and a voice on
# VOICE_ADDR (127.0.0.1:18180) that record the earlier sessions a continued conversation carries,
# for free; one model service per effort on the next ports (18191 the model's default, 18192 low),
# and a voice per effort and model on the six ports after VOICE_ADDR's. Publishes a copy of the
# mock interviewer for each setup, without its summary instruction, so ending a session starts no
# summary call. Calls
# the real model on your Claude login and draws from its usage limits (a full run takes an hour or
# more), unless MODEL_PROVIDER=fake; MODEL_PROVIDER=claude-api runs only with --budget. Run `npm ci`
# once first.
#   .claude/skills/measure/speed-test.sh [--count N] [--effort default|low] [--quick] [--sizes small,large,carried] [--turns N] [--budget DOLLARS]
set -euo pipefail
cd "$(dirname "$0")/../../.."
. .claude/skills/measure/own-voice.sh speed_test 127.0.0.1:18180 18190
if [ "$MODEL_PROVIDER" = claude-api ] && [[ " $* " != *" --budget "* && " $* " != *" --budget="* ]]; then
  echo "the API route is skipped without a budget: give --budget DOLLARS to run it"
  exit 0
fi

voice_port="${VOICE_ADDR##*:}"
voice_ports=$(seq $((voice_port + 1)) $((voice_port + 6)))
for port in $voice_ports $((MODEL_PORT + 1)) $((MODEL_PORT + 2)); do
  require_free_port "$port" "move the run: VOICE_ADDR=127.0.0.1:$((voice_port + 10000)) MODEL_PORT=$((MODEL_PORT + 10000)) .claude/skills/measure/speed-test.sh ..."
done
MODEL_PROVIDER=fake MODEL_FAKE_FIRST_TEXT_MS=0 MODEL_FAKE_CHARS_PER_SECOND=100000 own_voice_setup
# Inside $work, which the cleanup removes on every exit.
mkdir "$work/setups"
node .claude/skills/measure/speed-test.mts --agents "$work/setups"
VOICE_AGENTS_DIR="$work/setups" go run ./cmd/publish >/dev/null
wait_http "http://$model_host:$MODEL_PORT/"

# The order speed-test.mts counts the ports in: the filling voice, then per effort each model.
VOICE_MODEL=claude-haiku-5-5 start_voice fill
port=$MODEL_PORT
for effort in default low; do
  port=$((port + 1))
  (
    if [ "$effort" = default ]; then unset MODEL_EFFORT; else export MODEL_EFFORT="$effort"; fi
    MODEL_PORT=$port MODEL_MAX_TOKENS=1024 ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}" exec node services/model/src/main.ts >"$work/model-$effort.log" 2>&1
  ) &
  pids+=($!)
  wait_http "http://$model_host:$port/"
  for model in claude-haiku-5-5 claude-sonnet-5-5 claude-opus-5-5; do
    voice_port=$((voice_port + 1))
    VOICE_ADDR=127.0.0.1:$voice_port VOICE_MODEL_URL="http://$model_host:$port" VOICE_MODEL=$model VOICE_CARRIED_MAX_CHARS=250000 start_voice "$effort-$model"
  done
done
WORK="$work" DB="$db" node .claude/skills/measure/speed-test.mts "$@"
