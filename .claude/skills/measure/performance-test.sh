#!/usr/bin/env bash
# The speed test (speed-test.mts): Haiku, Sonnet and Opus at each prompt size and effort, several
# conversations per setup, the setups taking turns; writes a new results file under docs/measurements/.
# Then the memory test (memory-test.mts), unless --speed-only: the conversation file and its
# questions file in VOICE_GUIDE_MEMORY_DIR (~/Library/Application Support/voice-guide/memory-test
# unless set), the conversation recorded through a fake model service on the next port (18193) and
# a voice taking long turns (18187), then continued on each effort and model and asked every
# question, which Opus marks.
# --check-marker FILE only compares the marker's grades with the hand-marked answers in FILE.
# Starts its own database, a free fake model service (MODEL_PORT, 18190) and voice (VOICE_ADDR,
# 127.0.0.1:18180) that record the earlier sessions a continued conversation carries, a model service
# per effort (18191 default, 18192 low) and a voice per effort and model on the next six ports. Each
# setup gets its own copy of the mock interviewer, without its summary instruction. Calls the real
# model on your Claude login, drawing from its usage limits for an hour or more, unless
# MODEL_PROVIDER=fake; MODEL_PROVIDER=claude-api runs only with --budget. Run `npm ci` once first.
#   .claude/skills/measure/performance-test.sh [--count N] [--effort default|low] [--quick] [--sizes small,large,carried] [--turns N] [--budget DOLLARS] [--speed-only | --memory-only] [--memory-count N] [--conversation FILE] [--questions-file FILE] [--questions N] [--check-marker FILE]
set -euo pipefail
cd "$(dirname "$0")/../../.."
. .claude/skills/measure/own-voice.sh speed_test 127.0.0.1:18180 18190
if [ "$MODEL_PROVIDER" = claude-api ] && [[ " $* " != *" --budget "* && " $* " != *" --budget="* ]]; then
  echo "the API route is skipped without a budget: give --budget DOLLARS to run it"
  exit 0
fi

voice_port="${VOICE_ADDR##*:}"
voice_ports=$(seq $((voice_port + 1)) $((voice_port + 7)))
for port in $voice_ports $((MODEL_PORT + 1)) $((MODEL_PORT + 2)) $((MODEL_PORT + 3)); do
  require_free_port "$port" "move the run: VOICE_ADDR=127.0.0.1:$((voice_port + 10000)) MODEL_PORT=$((MODEL_PORT + 10000)) .claude/skills/measure/performance-test.sh ..."
done
MODEL_PROVIDER=fake MODEL_FAKE_FIRST_TEXT_MS=0 MODEL_FAKE_CHARS_PER_SECOND=100000 own_voice_setup
# Inside $work, which the cleanup removes on every exit.
mkdir "$work/setups"
node .claude/skills/measure/speed-test.mts --agents "$work/setups"
# Refuses here, before any voice starts, when a memory file is missing or doesn't match.
[[ " $* " == *" --speed-only "* ]] || node .claude/skills/measure/speed-test.mts --replies "$work/replies.json" "$@"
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
if [[ " $* " != *" --speed-only "* ]]; then
  (
    MODEL_PORT=$((MODEL_PORT + 3)) MODEL_PROVIDER=fake MODEL_FAKE_REPLIES="$work/replies.json" MODEL_FAKE_FIRST_TEXT_MS=0 MODEL_FAKE_CHARS_PER_SECOND=100000 exec node services/model/src/main.ts >"$work/model-record.log" 2>&1
  ) &
  pids+=($!)
  wait_http "http://$model_host:$((MODEL_PORT + 3))/"
  # A user turn of a real conversation can run to tens of thousands of characters; voice's limit
  # unless set is 4,000.
  VOICE_ADDR=127.0.0.1:$((voice_port + 1)) VOICE_MODEL_URL="http://$model_host:$((MODEL_PORT + 3))" VOICE_WORDS_MAX_CHARS=100000 start_voice record
fi
WORK="$work" DB="$db" node .claude/skills/measure/speed-test.mts "$@"
