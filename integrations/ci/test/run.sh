#!/bin/sh
# The checks are single-quoted on purpose: check() evals them later.
# shellcheck disable=SC2016
# Runs perfwatch.sh against test/mock.php (PerfWatch, GitHub and Bitbucket stand-ins).
# Needs php, curl and jq. Usage: integrations/ci/test/run.sh (TEST_SH=dash to try another shell)
set -eu

here=$(cd "$(dirname "$0")" && pwd)
script="$here/../perfwatch.sh"
port=${MOCK_PORT:-18765}
base="http://127.0.0.1:$port"
work=$(mktemp -d)
MOCK_STATE="$work/state"
export MOCK_STATE
mkdir -p "$MOCK_STATE"
php -S "127.0.0.1:$port" "$here/mock.php" > "$work/server.log" 2>&1 &
server=$!
trap 'kill $server 2> /dev/null; wait $server 2> /dev/null || true; rm -rf "$work"' EXIT
i=0
until curl -s -o /dev/null "$base/"; do
    i=$((i + 1))
    [ "$i" -lt 50 ] || { echo "mock server didn't start"; cat "$work/server.log"; exit 1; }
    sleep 0.1
done

failures=0
pass() { printf 'ok   %s\n' "$1"; }
fail() {
    printf 'FAIL %s\n' "$1"
    failures=$((failures + 1))
}
check() { if eval "$2"; then pass "$1"; else fail "$1"; fi; }

# reset <scenario>: a fresh state and working directory
reset() {
    rm -rf "$MOCK_STATE" "$work/run"
    mkdir -p "$MOCK_STATE" "$work/run"
    printf '%s' "$1" > "$MOCK_STATE/scenario"
}
# run <expected exit> <args...> with env from $ENV (space-separated VAR=value)
run() {
    want=$1
    shift
    set +e
    # shellcheck disable=SC2086
    (cd "$work/run" && env -i PATH="$PATH" HOME="$work" PERFWATCH_URL="$base" PERFWATCH_TOKEN=deploy-token \
        PERFWATCH_BASE_URL=https://staging.example $ENV ${TEST_SH:-sh} "$script" "$@") > "$work/out" 2>&1
    got=$?
    set -e
    if [ "$got" != "$want" ]; then
        fail "exit $got, wanted $want"
        sed 's/^/     | /' "$work/out"
    fi
}
reqs() { jq -c "select($1)" "$MOCK_STATE/requests.log"; }
count() { reqs "$1" | wc -l | tr -d ' '; }

echo "# deploy"
reset passed
ENV="PERFWATCH_RELEASE=v1.2"
run 0 deploy
check "posts the release" '[ "$(count '"'"'.method == "POST" and .path == "/api/deploys" and (.body | contains("release=v1.2"))'"'"')" = 1 ]'

echo "# no token"
reset passed
ENV="PERFWATCH_TOKEN="
run 0 check
check "skips without calling PerfWatch" '[ ! -s "$MOCK_STATE/requests.log" ] && grep -q "No PerfWatch token" "$work/out"'

echo "# refused"
reset refused
ENV=""
run 2 check
check "says why" 'grep -q "refused the check (422)" "$work/out"'

echo "# gives up waiting"
reset stuck
ENV="PERFWATCH_TIMEOUT=0"
run 2 check
check "says it stopped the check" 'grep -q "so it was stopped" "$work/out"'
check "stops it in PerfWatch" '[ "$(count '"'"'.method == "DELETE" and .path == "/api/checks/0193aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee"'"'"')" = 1 ]'

echo "# plain CI, passed"
reset passed
ENV="PERFWATCH_PATHS=/ PERFWATCH_DEVICES=mobile PERFWATCH_A11Y=warn"
run 0 check
check "sends the options" '[ "$(count '"'"'.path == "/api/checks" and (.body | contains("paths[]=%2F") and contains("devices[]=mobile") and contains("a11y=warn"))'"'"')" = 1 ]'
check "waits while running" '[ "$(count '"'"'.query.format == "text"'"'"')" = 2 ]'
check "writes the reports" '[ -s "$work/run/perfwatch-report/report.md" ] && [ -s "$work/run/perfwatch-report/junit.xml" ]'
check "prints the result" 'grep -q "PASS /basket" "$work/out"'

echo "# GitHub pull request, failed"
reset failed
printf '{"pull_request":{"number":5,"head":{"sha":"def456"}}}' > "$work/event.json"
summary="$work/summary.md"
outputs="$work/outputs"
: > "$summary"
: > "$outputs"
ENV="GITHUB_ACTIONS=true GITHUB_SHA=abc123 GITHUB_REPOSITORY=o/r GITHUB_EVENT_PATH=$work/event.json GITHUB_TOKEN=gh-token PERFWATCH_GITHUB_API=$base/gh GITHUB_STEP_SUMMARY=$summary GITHUB_OUTPUT=$outputs"
run 1 check
check "release defaults to the pull request's own commit, not the merge commit" '[ "$(count '"'"'.path == "/api/checks" and (.body | contains("release=def456"))'"'"')" = 1 ]'
check "annotates the failure" 'grep -q "::error title=PerfWatch::FAIL /basket" "$work/out"'
check "adds the job summary" 'grep -q "staging check failed" "$summary"'
check "sets outputs" 'grep -q "^status=failed" "$outputs" && grep -q "^report_url=http" "$outputs"'
check "pages through comments, then posts one" '[ "$(count '"'"'.method == "GET" and (.path | endswith("/issues/5/comments"))'"'"')" = 2 ] && [ "$(count '"'"'.method == "POST" and (.path | startswith("/gh/"))'"'"')" = 1 ]'
rm -f "$MOCK_STATE/polls"
printf passed > "$MOCK_STATE/scenario"
run 0 check
check "the second run updates the same comment" '[ "$(count '"'"'.method == "PATCH" and .path == "/gh/repos/o/r/issues/comments/1"'"'"')" = 1 ] && [ "$(jq length "$MOCK_STATE/comments.json")" = 1 ] && jq -e ".\"1\".body | contains(\"passed\")" "$MOCK_STATE/comments.json" > /dev/null'

echo "# GitHub, token can't comment"
reset passed
ENV="GITHUB_ACTIONS=true GITHUB_REPOSITORY=o/r GITHUB_EVENT_PATH=$work/event.json GITHUB_TOKEN=read-only PERFWATCH_GITHUB_API=$base/gh"
run 0 check
check "says so and still passes" 'grep -q "needs pull-requests: write" "$work/out"'

echo "# GitHub push (no pull request)"
reset passed
printf '{"ref":"refs/heads/main"}' > "$work/push.json"
ENV="GITHUB_ACTIONS=true GITHUB_REPOSITORY=o/r GITHUB_EVENT_PATH=$work/push.json GITHUB_TOKEN=gh-token PERFWATCH_GITHUB_API=$base/gh"
run 0 check
check "doesn't look for comments" '[ "$(count '"'"'.path | startswith("/gh/")'"'"')" = 0 ]'

echo "# Bitbucket pull request, failed"
reset failed
BB="BITBUCKET_BUILD_NUMBER=3 BITBUCKET_COMMIT=abc123 BITBUCKET_REPO_FULL_NAME=ws/repo BITBUCKET_PR_ID=7 PERFWATCH_BITBUCKET_API=$base/bb PERFWATCH_BITBUCKET_INSIGHTS_API=$base/bbi PERFWATCH_BITBUCKET_PROXY="
ENV="$BB"
run 1 check
check "copies JUnit for the Tests tab" '[ -s "$work/run/test-results/perfwatch.xml" ]'
check "adds a failed Code Insights report" '[ "$(count '"'"'.method == "PUT" and (.path | endswith("/reports/perfwatch-check")) and ((.body | fromjson).result == "FAILED")'"'"')" = 1 ]'
check "with an annotation per failing page and new issue" '[ "$(reqs '"'"'.path | endswith("/annotations")'"'"' | jq ".body | fromjson | length")" = 2 ]'
check "without a token, says how to get a comment" 'grep -q "PERFWATCH_BITBUCKET_TOKEN" "$work/out" && [ "$(count '"'"'.path | startswith("/bb/")'"'"')" = 0 ]'

reset failed
ENV="$BB PERFWATCH_BITBUCKET_TOKEN=bb-token"
run 1 check
check "posts a comment with a bearer token" '[ "$(count '"'"'.method == "POST" and .path == "/bb/repositories/ws/repo/pullrequests/7/comments" and .auth == "Bearer bb-token"'"'"')" = 1 ]'
rm -f "$MOCK_STATE/polls"
printf passed > "$MOCK_STATE/scenario"
ENV="$BB PERFWATCH_BITBUCKET_TOKEN=api-token PERFWATCH_BITBUCKET_USER=me@example.com"
run 0 check
check "updates it (skipping a deleted one) with email and API token" '[ "$(count '"'"'.method == "PUT" and .path == "/bb/repositories/ws/repo/pullrequests/7/comments/1"'"'"')" = 1 ] && [ "$(jq length "$MOCK_STATE/comments.json")" = 1 ]'
check "a passing check reports PASSED" '[ "$(count '"'"'.method == "PUT" and ((.body | fromjson? | .result) == "PASSED")'"'"')" = 1 ]'

echo
if [ "$failures" -gt 0 ]; then
    echo "$failures failed"
    exit 1
fi
echo "All passed"
