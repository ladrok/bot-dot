# The quick half of the stand-in docker (fake-docker.js), read by the `docker` that helpers.fakeDocker() writes, with
# FAKE_DOCKER_OUT set. Starting Node costs about 12 ms of CPU, and most calls of install.sh get no answer (#1728): those
# are only written down here, and the shell ends. Every other call goes on to fake-docker.js, which knows all the answers.
#
# Only a call that fake-docker.js would answer with nothing and exit 0 may end here; when in doubt it goes on. A verb not
# listed goes on: these are the ones the installer's tests ask for. test/fake-docker.test.js compares the two halves, and
# fails on a steering file, verb (args[0], args[1]) or args.includes() word it finds in fake-docker.js and does not compare.
# Shell built-ins only: some tests leave everything else off PATH.
fake_docker_quick() {
  case "${1:-}" in
    --version|version|compose|save|volume) ;;
    run) ;; # but the signature check, below
    info) [ ! -e "$FAKE_DOCKER_OUT/down" ] || return 1 ;;
    pull) [ ! -e "$FAKE_DOCKER_OUT/private" ] && [ ! -e "$FAKE_DOCKER_OUT/missing" ] || return 1 ;;
    image) [ ! -e "$FAKE_DOCKER_OUT/host.json" ] && [ ! -e "$FAKE_DOCKER_OUT/image.json" ] || return 1 ;;
    *) return 1 ;;
  esac
  fake_docker_line=''
  for fake_docker_arg in "$@"; do
    case "$fake_docker_arg" in
      /check/lib/signed-image.js) return 1 ;; # the signature check has an answer
      *[\"\\]*|*[[:cntrl:]]*) return 1 ;; # JSON writes these another way
    esac
    fake_docker_line="$fake_docker_line,\"$fake_docker_arg\""
  done
  # One short write, so that two calls at once don't mix their lines.
  [ "${#fake_docker_line}" -lt 1000 ] || return 1
  { printf '{"args":[%s]}\n' "${fake_docker_line#,}" >> "$FAKE_DOCKER_OUT/calls.jsonl"; } 2>/dev/null
}
fake_docker_quick "$@" && exit 0
