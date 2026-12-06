#!/usr/bin/env bash
# Starts and follows the release workflows for Build all (.github/workflows/build-all.yml). Each one runs as its own
# workflow run, as if the owner had started it by hand, so its version (its own run number), its tests gate and its
# publishing stay exactly as they are.
#
#   build-all.sh start <workflow>          starts it on main, prints its run id
#   build-all.sh find <workflow> <since>   the first run by hand of it on main created at or after <since>, or nothing
#                                          (nothing is exit 0 and no output; exit 3 is "could not look": try again, and
#                                          never take it for "there is none", or a second release gets started)
#   build-all.sh wait <run id> <label>     waits for it to end, adds a line to the job summary; fails when it failed
#   build-all.sh created <run id>          when that run was created
#
# Needs GH_TOKEN (actions: write to start, read to follow) and GITHUB_REPOSITORY.
#
# GitHub's API fails now and then (a 502 after 46 minutes of waiting ended a whole Build all while the run it followed
# was fine). A failed look is not an answer: finding a run says so (exit 3, apart from finding none), following one
# tries again, and only BUILD_ALL_API_TRIES looks in a row that all fail end the job.
set -euo pipefail

POLL="${BUILD_ALL_POLL:-20}"     # seconds between looks at a run
TRIES="${BUILD_ALL_TRIES:-30}"   # looks for a run just started, before giving up
API_TRIES="${BUILD_ALL_API_TRIES:-15}"   # failed looks in a row, before giving up on the API

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# Finding none is exit 0 and no output; a failed look is exit 3, so a caller never takes it for none.
find_run() {
  gh run list --repo "$GITHUB_REPOSITORY" --workflow "$1" --event workflow_dispatch --branch main --limit 20 \
    --json databaseId,createdAt --jq "[.[] | select(.createdAt >= \"$2\")] | sort_by(.createdAt) | first | .databaseId // empty" \
    || { echo "looking for a run of $1 failed" >&2; return 3; }
}

# Looks at a run, as often as it takes to get an answer, and prints it.
view_run() {
  local out failed=0
  while ! out="$(gh run view "$1" --repo "$GITHUB_REPOSITORY" --json "$2" --jq "$3")"; do
    failed=$((failed + 1))
    if [ "$failed" -ge "$API_TRIES" ]; then
      echo "looking at run $1 failed $failed times in a row, giving up" >&2
      return 1
    fi
    echo "looking at run $1 failed ($failed of $API_TRIES), trying again" >&2
    sleep "$POLL"
  done
  echo "$out"
}

# A dispatch answers with no run id, so the run is found by when it was created.
start_run() {
  local since id rc
  since="$(now)"
  gh workflow run "$1" --repo "$GITHUB_REPOSITORY" --ref main >&2
  for _ in $(seq "$TRIES"); do
    rc=0
    id="$(find_run "$1" "$since")" || rc=$?
    [ "$rc" -ne 0 ] || [ -z "$id" ] || { echo "$id"; return 0; }   # a failed look is "not yet", like none
    sleep "$POLL"
  done
  echo "$1 was started but no run of it showed up" >&2
  return 1
}

wait_run() {
  local id="$1" label="$2" state url conclusion
  [ -n "$id" ] || { echo "$label: no run to follow" >&2; return 1; }
  url="https://github.com/$GITHUB_REPOSITORY/actions/runs/$id"
  echo "Following $label: $url" >&2
  while :; do
    state="$(view_run "$id" status,conclusion '.status + " " + .conclusion')"
    [ "${state%% *}" = completed ] && break
    sleep "$POLL"
  done
  conclusion="${state#* }"
  echo "$label: $conclusion" >&2
  [ -z "${GITHUB_STEP_SUMMARY:-}" ] || echo "- $label: [$conclusion]($url)" >> "$GITHUB_STEP_SUMMARY"
  [ "$conclusion" = success ]
}

case "${1:-}" in
  start) start_run "$2" ;;
  find) find_run "$2" "$3" ;;
  created) view_run "$2" createdAt .createdAt ;;
  wait) wait_run "$2" "$3" ;;
  *) echo "usage: build-all.sh start <workflow> | find <workflow> <since> | wait <run id> <label> | created <run id>" >&2; exit 2 ;;
esac
