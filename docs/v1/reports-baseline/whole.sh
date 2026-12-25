#!/bin/bash
# The whole call of a client beside the engine alone, on copies of the saved
# databases.
#
#   OUT         a new directory for the results
#   CORE_RUNS   the directory with screen-500000-107.db and export-48000.db
#   BOOKS_DATA  the directory books-data that `measure.sh books-data` made
#   TREES       the directory with the clones go-bench and books
#   OVERLAY     optional: take core_whole_test.go and books_whole_test.go from
#               this directory, and leave the clones as they are
set -eu
: "${OUT:?set OUT}" "${CORE_RUNS:?set CORE_RUNS}" "${BOOKS_DATA:?set BOOKS_DATA}" "${TREES:?set TREES}"
CORE=$TREES/go-bench/core/server BOOKS=$TREES/books/server
unset REPORTS_CORPUS GOWORK
mkdir -p "$OUT"/{gate,db,statements,tmp}
overlay=()
if [ -n "${OVERLAY:-}" ]; then
    printf '{"Replace":{"%s":"%s","%s":"%s"}}\n' \
        "$CORE/reports/baseline_whole_test.go" "$OVERLAY/core_whole_test.go" \
        "$BOOKS/baseline_whole_test.go" "$OVERLAY/books_whole_test.go" >"$OUT/overlay.json"
    overlay=(-overlay "$OUT/overlay.json")
fi
(cd "$CORE/reports" && go test ${overlay[@]+"${overlay[@]}"} -p 2 -c -o "$OUT/core.test" .)
(cd "$BOOKS" && go test ${overlay[@]+"${overlay[@]}"} -p 2 -c -o "$OUT/books.test" .)

run() { # <id> <binary> <directory> <words of the environment>...
    local id=$1 bin=$2 dir=$3
    shift 3
    touch "$OUT/gate/$id.go" "$OUT/gate/$id.end"
    (cd "$dir" && env TMPDIR="$OUT/tmp" BASELINE_DIR="$OUT" BASELINE_ID="$id" BASELINE_MODE=whole "$@" \
        "$bin" -test.v -test.timeout 5m -test.run 'TestBaselineWhole$') >"$OUT/$id.log" 2>&1 || { echo "FAILED: $OUT/$id.log"; exit 1; }
    [ -s "$OUT/gate/$id.done" ] || { echo "FAILED, no run: $OUT/$id.log"; exit 1; }
    echo "good: $id, peak memory $(cat "$OUT/gate/$id.done")"
}
for id in screen export; do
    file=screen-500000-107.db
    if [ $id = export ]; then file=export-48000.db; fi
    run $id "$OUT/core.test" "$CORE/reports" BASELINE_WHOLE=$id BASELINE_DB="$CORE_RUNS/$file"
done
for id in gl sheet; do
    book=gl-500k
    if [ $id = sheet ]; then book=statements-500k; fi
    mkdir "$OUT/tmp/$book"
    cp -c -R "$BOOKS_DATA/$book/pb_data" "$BOOKS_DATA/$book/state.json" "$OUT/tmp/$book/"
    run $id "$OUT/books.test" "$BOOKS" BASELINE_WHOLE=$id BASELINE_STEP=timed BASELINE_DATA="$OUT/tmp/$book" \
        BASELINE_SOURCE="$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["source"])' "$BOOKS_DATA/$book/state.json")"
done
rm -r "${OUT:?}/tmp"
