#!/usr/bin/env bash
# Writes CHANGELOG.md from the git history: one section per release tag (vX.Y.Z), newest first,
# with a line for each commit in it (the first sentence of its message). Commits after the newest
# tag go under "Unreleased". The admin Upgrade page shows this file.
#
#   ./deploy/changelog.sh            rewrite CHANGELOG.md
#   ./deploy/changelog.sh --check    fail if CHANGELOG.md is out of date (for CI)
#
# Run it before tagging a release, commit the result, then tag.
set -euo pipefail
cd "$(dirname "$0")/.."

repo_url="https://github.com/${PERFWATCH_RELEASE_REPO:-getperfwatch/perfwatch}"

# Release tags, newest first.
tags=()
while IFS= read -r t; do tags+=("$t"); done < <(git tag --list 'v[0-9]*.[0-9]*.[0-9]*' --sort=-version:refname)

# The commits in a range as bullets: the first sentence of each subject, merges left out.
bullets() {
  git log --no-merges --format='%s' "$1" | sed -E 's/^(([^.]|\.[^ ])*\.)( .*)?$/\1/; s/^/- /'
}

out="$(mktemp)"
trap 'rm -f "$out"' EXIT
{
  echo "# Changelog"
  echo
  echo "What changed in each PerfWatch release, newest first. Written by \`deploy/changelog.sh\` from the git history."

  if [ ${#tags[@]} -gt 0 ]; then
    unreleased="$(bullets "${tags[0]}..HEAD")"
  else
    unreleased="$(bullets HEAD)"
  fi
  if [ -n "$unreleased" ]; then
    printf '\n## Unreleased\n\n%s\n' "$unreleased"
  fi

  for i in "${!tags[@]}"; do
    tag="${tags[$i]}"
    date="$(git log -1 --format=%ad --date=short "$tag")"
    printf '\n## [%s](%s/releases/tag/%s) - %s\n\n' "${tag#v}" "$repo_url" "$tag" "$date"
    next=$((i + 1))
    if [ "$next" -lt ${#tags[@]} ]; then
      bullets "${tags[$next]}..$tag"
    else
      echo "- First release."
    fi
  done
} > "$out"

if [ "${1:-}" = "--check" ]; then
  if ! diff -q "$out" CHANGELOG.md > /dev/null 2>&1; then
    echo "CHANGELOG.md is out of date: run ./deploy/changelog.sh and commit it." >&2
    exit 1
  fi
  echo "CHANGELOG.md is up to date."
else
  cp "$out" CHANGELOG.md
  echo "Wrote CHANGELOG.md (${#tags[@]} releases)."
fi
