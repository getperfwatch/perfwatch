#!/bin/sh
# PerfWatch for any CI system: mark a release, or lab-test a staging build and
# fail the job when it misses the site's budgets or gets slower than production.
#
#   perfwatch.sh deploy     mark a release
#   perfwatch.sh check      run a staging check, wait for it, report it
#
# Needs sh, curl and jq. Configured by environment variables:
#   PERFWATCH_URL           your PerfWatch address (required)
#   PERFWATCH_TOKEN         the site's deploy token (required; keep it in a CI secret)
#   PERFWATCH_RELEASE       release name, default the commit SHA
#   PERFWATCH_BASE_URL      check: the staging address to test (required)
#   PERFWATCH_PATHS         check: paths, separated by spaces or new lines (default: the site's lab pages)
#   PERFWATCH_DEVICES       check: mobile, desktop or both (default: the site's lab devices)
#   PERFWATCH_A11Y          check: true to fail on new accessibility issues, warn to report them only
#   PERFWATCH_TIMEOUT       check: minutes to wait, default 20
#   PERFWATCH_REPORT_DIR    check: where to write junit.xml and report.md, default perfwatch-report
#
# Pull request comments (optional; without a token the result still goes to the job's own reports):
#   GitHub:     PERFWATCH_GITHUB_TOKEN or GITHUB_TOKEN, with pull-requests: write
#   Bitbucket:  PERFWATCH_BITBUCKET_TOKEN, a repository or workspace access token with pullrequest:write,
#               or an Atlassian API token with PERFWATCH_BITBUCKET_USER set to its account's email.
#               Bitbucket also gets a Code Insights report, which needs no token.
#
# Exit codes: 0 passed, 1 failed, 2 PerfWatch refused the request or the check timed out.

set -eu
set -f

VERSION=1
say() { printf '%s\n' "$*"; }
warn() { printf 'PerfWatch: %s\n' "$*" >&2; }
die() {
    if [ -n "${GITHUB_ACTIONS:-}" ]; then printf '::error::%s\n' "$1"; else warn "$1"; fi
    exit "${2:-2}"
}

command -v curl > /dev/null || die "curl is needed"
command -v jq > /dev/null || die "jq is needed"

mode="${1:-${PERFWATCH_MODE:-}}"
case "$mode" in
    deploy | check) ;;
    *) die "Usage: perfwatch.sh deploy|check (got '${mode}')" ;;
esac

# Which CI system, and the commit it's building.
ci=other
sha=""
if [ -n "${GITHUB_ACTIONS:-}" ]; then
    ci=github
    sha="${GITHUB_SHA:-}"
    # On a pull request GITHUB_SHA is a temporary merge commit: name the pull request's own commit.
    if [ -n "${GITHUB_EVENT_PATH:-}" ] && [ -f "$GITHUB_EVENT_PATH" ]; then
        head=$(jq -r '.pull_request.head.sha // empty' "$GITHUB_EVENT_PATH" 2> /dev/null || true)
        [ -n "$head" ] && sha="$head"
    fi
elif [ -n "${BITBUCKET_BUILD_NUMBER:-}" ]; then
    ci=bitbucket
    sha="${BITBUCKET_COMMIT:-}"
elif [ -n "${GITLAB_CI:-}" ]; then
    ci=gitlab
    sha="${CI_COMMIT_SHA:-}"
fi

if [ -z "${PERFWATCH_TOKEN:-}" ]; then
    # Pull requests from forks don't get the repository's secrets: not this change's fault.
    say "No PerfWatch token: skipped. Add PERFWATCH_TOKEN as a CI secret (pull requests from forks don't get secrets)."
    exit 0
fi
[ -n "${PERFWATCH_URL:-}" ] || die "PERFWATCH_URL is needed (your PerfWatch address)"

api="${PERFWATCH_URL%/}/api"
release="${PERFWATCH_RELEASE:-$sha}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# curl to PerfWatch: writes the body to $tmp/body, prints the HTTP status.
pw() {
    curl -sS -o "$tmp/body" -w '%{http_code}' -H "Authorization: Bearer $PERFWATCH_TOKEN" -H 'Accept: application/json' \
        -H "User-Agent: perfwatch-ci/$VERSION" "$@" || echo 000
}

if [ "$mode" = deploy ]; then
    code=$(pw -X POST "$api/deploys" --data-urlencode "release=$release")
    case "$code" in 2*) ;; *) die "PerfWatch refused the release marker ($code): $(cat "$tmp/body")" ;; esac
    say "Marked release $release in PerfWatch."
    [ -n "${GITHUB_OUTPUT:-}" ] && say "status=recorded" >> "$GITHUB_OUTPUT"
    exit 0
fi

# ---- check ----
[ -n "${PERFWATCH_BASE_URL:-}" ] || die "check needs PERFWATCH_BASE_URL (the staging address to test)"
set -- --data-urlencode "base_url=$PERFWATCH_BASE_URL"
[ -n "$release" ] && set -- "$@" --data-urlencode "release=$release"
for p in ${PERFWATCH_PATHS:-}; do set -- "$@" --data-urlencode "paths[]=$p"; done
for d in ${PERFWATCH_DEVICES:-}; do set -- "$@" --data-urlencode "devices[]=$d"; done
case "${PERFWATCH_A11Y:-false}" in
    true | 1) set -- "$@" --data-urlencode "a11y=1" ;;
    warn) set -- "$@" --data-urlencode "a11y=warn" ;;
esac

code=$(pw -X POST "$api/checks" "$@")
[ "$code" = 202 ] || die "PerfWatch refused the check ($code): $(cat "$tmp/body")"
id=$(jq -r .id "$tmp/body")
report=$(jq -r .report_url "$tmp/body")
say "Started staging check $id: $report"
[ -n "${GITHUB_OUTPUT:-}" ] && say "report_url=$report" >> "$GITHUB_OUTPUT"

# Giving up (or the job being cancelled) stops the check too, so its tests still
# queued don't run later against whatever staging then serves.
stop_check() { pw -X DELETE "$api/checks/$id" > /dev/null || :; }
trap 'stop_check; exit 130' INT TERM
deadline=$(($(date +%s) + ${PERFWATCH_TIMEOUT:-20} * 60))
while :; do
    # Each request holds for up to 25 seconds while the check runs.
    code=$(pw "$api/checks/$id?wait=1&format=text")
    [ "$code" = 200 ] || die "PerfWatch didn't answer for check $id ($code): $(cat "$tmp/body")"
    status=$(head -n 1 "$tmp/body")
    [ "$status" != running ] && break
    [ "$(date +%s)" -lt "$deadline" ] || { stop_check; die "Staging check still running after ${PERFWATCH_TIMEOUT:-20} minutes, so it was stopped: $report"; }
done
trap - INT TERM
tail -n +2 "$tmp/body"
cp "$tmp/body" "$tmp/text"

out="${PERFWATCH_REPORT_DIR:-perfwatch-report}"
mkdir -p "$out"
[ "$(pw "$api/checks/$id?format=markdown")" = 200 ] && cp "$tmp/body" "$out/report.md"
[ "$(pw "$api/checks/$id?format=junit")" = 200 ] && cp "$tmp/body" "$out/junit.xml"
[ "$(pw "$api/checks/$id")" = 200 ] && cp "$tmp/body" "$out/check.json"
say "Wrote $out/report.md and $out/junit.xml"

# The report's first line is a hidden marker: a comment starting with it is ours, to update rather than add another.
marker=$(head -n 1 "$out/report.md" 2> /dev/null || true)

github() {
    token="${PERFWATCH_GITHUB_TOKEN:-${GITHUB_TOKEN:-}}"
    [ -n "${GITHUB_STEP_SUMMARY:-}" ] && cat "$out/report.md" >> "$GITHUB_STEP_SUMMARY"
    say "status=$status" >> "${GITHUB_OUTPUT:-/dev/null}"
    if [ "$status" != passed ]; then
        grep -E '^(FAIL|NEW) ' "$tmp/text" | while IFS= read -r line; do printf '::error title=PerfWatch::%s\n' "$line"; done || true
    fi
    pr=""
    [ -n "${GITHUB_EVENT_PATH:-}" ] && [ -f "$GITHUB_EVENT_PATH" ] && pr=$(jq -r '.pull_request.number // empty' "$GITHUB_EVENT_PATH")
    [ -n "$pr" ] || return 0
    if [ -z "$token" ]; then
        say "To get the result as a pull request comment, pass a GitHub token with pull-requests: write."
        return 0
    fi
    gh_api="${PERFWATCH_GITHUB_API:-${GITHUB_API_URL:-https://api.github.com}}"
    ghapi() {
        curl -sS -o "$tmp/gh" -w '%{http_code}' -H "Authorization: Bearer $token" -H 'Accept: application/vnd.github+json' \
            -H 'X-GitHub-Api-Version: 2022-11-28' -H "User-Agent: perfwatch-ci/$VERSION" "$@" || echo 000
    }
    existing=""
    page=1
    while [ "$page" -le 20 ]; do
        [ "$(ghapi "$gh_api/repos/$GITHUB_REPOSITORY/issues/$pr/comments?per_page=100&page=$page")" = 200 ] || break
        existing=$(jq -r --arg m "$marker" '[.[] | select(.body | startswith($m))][0].id // empty' "$tmp/gh")
        [ -n "$existing" ] && break
        [ "$(jq length "$tmp/gh")" -lt 100 ] && break
        page=$((page + 1))
    done
    jq -Rs '{body: .}' "$out/report.md" > "$tmp/payload"
    if [ -n "$existing" ]; then
        code=$(ghapi -X PATCH "$gh_api/repos/$GITHUB_REPOSITORY/issues/comments/$existing" --data-binary "@$tmp/payload")
        done_msg="Updated the pull request comment."
    else
        done_msg="Commented on the pull request."
        code=$(ghapi -X POST "$gh_api/repos/$GITHUB_REPOSITORY/issues/$pr/comments" --data-binary "@$tmp/payload")
    fi
    case "$code" in
        2*) say "$done_msg" ;;
        403 | 404) say "Couldn't comment on the pull request ($code): the token needs pull-requests: write (pull requests from forks can't get it)." ;;
        *) warn "Couldn't comment on the pull request ($code): $(cat "$tmp/gh")" ;;
    esac
}

bitbucket() {
    # Bitbucket Pipelines reads JUnit files under test-results/ for its Tests tab.
    mkdir -p test-results
    cp "$out/junit.xml" test-results/perfwatch.xml 2> /dev/null || true
    repo="${BITBUCKET_REPO_FULL_NAME:-}"
    [ -n "$repo" ] || return 0
    bb_api="${PERFWATCH_BITBUCKET_API:-https://api.bitbucket.org/2.0}"

    # Code Insights: through the pipeline's own proxy, no token needed.
    if [ -n "$sha" ]; then
        insights="${PERFWATCH_BITBUCKET_INSIGHTS_API:-http://api.bitbucket.org/2.0}"
        proxy="${PERFWATCH_BITBUCKET_PROXY-http://localhost:29418}"
        ins() {
            if [ -n "$proxy" ]; then set -- --proxy "$proxy" "$@"; fi
            curl -sS -o "$tmp/ins" -w '%{http_code}' -H 'Content-Type: application/json' "$@" || echo 000
        }
        url="$insights/repositories/$repo/commit/$sha/reports/perfwatch-check"
        jq --arg link "$report" '{
            title: "PerfWatch staging check", reporter: "PerfWatch", report_type: "TEST", link: $link,
            result: (if .status == "passed" then "PASSED" else "FAILED" end),
            details: .summary,
            data: ([
                {title: "Pages passed", type: "TEXT", value: "\([.pages[] | select(.passed)] | length) of \(.pages | length)"},
                {title: "Lowest score", type: "NUMBER", value: ([.pages[].values.score | numbers] | min // 0 | floor)}
            ] + (if .accessibility.new_count != null then [{title: "New accessibility issues", type: "NUMBER", value: .accessibility.new_count}] else [] end))
        }' "$out/check.json" > "$tmp/payload"
        code=$(ins -X PUT "$url" --data-binary "@$tmp/payload")
        case "$code" in
            2*)
                jq --arg link "$report" '[
                    (.pages[] | select(.passed | not) | {
                        external_id: ("page-" + .device + "-" + (.path | @base64)), annotation_type: "BUG", severity: "HIGH",
                        summary: ((.path + " (" + .device + "): " + (.problems | join("; "))) | .[0:440]), link: $link
                    }),
                    ((.accessibility.new // [])[] | {
                        external_id: ("a11y-" + .rule + "-" + (.path | @base64)), annotation_type: "BUG",
                        severity: (if .impact == "critical" then "CRITICAL" else "HIGH" end),
                        summary: ((.path + ": " + .help + " (" + (.criteria | join(", ")) + ")") | .[0:440]), link: $link
                    })
                ] | .[0:100]' "$out/check.json" > "$tmp/payload"
                if [ "$(jq length "$tmp/payload")" -gt 0 ]; then
                    code=$(ins -X POST "$url/annotations" --data-binary "@$tmp/payload")
                    case "$code" in 2*) ;; *) warn "Couldn't add Code Insights annotations ($code)" ;; esac
                fi
                say "Added a Code Insights report to commit $sha."
                ;;
            *) warn "Couldn't add a Code Insights report ($code): $(head -c 300 "$tmp/ins" 2> /dev/null)" ;;
        esac
    fi

    pr="${BITBUCKET_PR_ID:-}"
    [ -n "$pr" ] || return 0
    token="${PERFWATCH_BITBUCKET_TOKEN:-}"
    if [ -z "$token" ]; then
        say "To get the result as a pull request comment too, add PERFWATCH_BITBUCKET_TOKEN (an access token with pullrequest:write)."
        return 0
    fi
    bb() {
        if [ -n "${PERFWATCH_BITBUCKET_USER:-}" ]; then
            set -- -u "$PERFWATCH_BITBUCKET_USER:$token" "$@"
        else
            set -- -H "Authorization: Bearer $token" "$@"
        fi
        curl -sS -o "$tmp/bb" -w '%{http_code}' -H 'Content-Type: application/json' -H "User-Agent: perfwatch-ci/$VERSION" "$@" || echo 000
    }
    existing=""
    next="$bb_api/repositories/$repo/pullrequests/$pr/comments?pagelen=100"
    n=0
    while [ -n "$next" ] && [ "$n" -lt 20 ]; do
        [ "$(bb "$next")" = 200 ] || break
        existing=$(jq -r --arg m "$marker" '[.values[] | select((.deleted | not) and (.content.raw | startswith($m)))][0].id // empty' "$tmp/bb")
        [ -n "$existing" ] && break
        next=$(jq -r '.next // empty' "$tmp/bb")
        n=$((n + 1))
    done
    jq -Rs '{content: {raw: .}}' "$out/report.md" > "$tmp/payload"
    if [ -n "$existing" ]; then
        code=$(bb -X PUT "$bb_api/repositories/$repo/pullrequests/$pr/comments/$existing" --data-binary "@$tmp/payload")
        done_msg="Updated the pull request comment."
    else
        done_msg="Commented on the pull request."
        code=$(bb -X POST "$bb_api/repositories/$repo/pullrequests/$pr/comments" --data-binary "@$tmp/payload")
    fi
    case "$code" in
        2*) say "$done_msg" ;;
        *) warn "Couldn't comment on the pull request ($code): $(head -c 300 "$tmp/bb")" ;;
    esac
}

case "$ci" in
    github) github ;;
    bitbucket) bitbucket ;;
esac

case "$status" in
    passed) exit 0 ;;
    failed)
        say "Staging check failed. Report: $report"
        exit 1
        ;;
    *) die "Staging check ended as '$status': $report" ;;
esac
