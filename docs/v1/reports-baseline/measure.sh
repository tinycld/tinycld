#!/bin/bash
# The speed baseline of the old report engine (task 1b, steps 7, 7b and 7c).
#
#   measure.sh core          steps 7 and 7b, in the turn of the lane
#   measure.sh books-data    makes and saves the databases of step 7c, in one slot
#   measure.sh books         step 7c on the saved databases, in the turn of the lane
#   measure.sh clean         deletes the saved databases and left-over data, in one slot
#   ... --only <regex>       only the cases whose name matches
#   ... --again <regex>      a turn runs the cases that match a second time
#   ... --smoke              the smallest sizes, in one slot, with worker caps; no quiet-request
#   ... --proof              --smoke with the check of each case and the repeats of a
#                            turn, to prove them. A number in <run directory>/limit
#                            is then the limit in place of 8. No measurement.
#
# One process at a time; no process waits with data in memory. A second start
# of books-data makes only the databases that are missing.
#
# In the turn it measures only when both slots are taken and the load is below 8.
# The two waits together have WAITS minutes; after them it gives all back.
#
# It also looks before each case of a turn: the load average of 1 minute, and the
# processor cores that all other programs use now (OTHERS; the average is late,
# and our own last case is in it). Both must be below 8. It waits CASE_WAIT
# minutes for that, then drops the case. During a case it looks every 3 seconds
# (load.log). A case that was dropped, or that had 8 or more, runs one time again
# at the end. Each repeat has its own results, in <run directory>/again-<n>/.
# processes.log has, for each look, the programs with the most CPU; results.md names
# the cases where another program had more than half a core.
# quiet-request and the slots stay until all repeats are done. A line written to
# <run directory>/again in the turn is a regex of cases to run again too.
#
# Peak memory of one process, measured: core 0.9 GB (the CSV of 48,000 lines),
# books-data 0.9 GB (Form1099-L), smoke of books 311 MiB (statements-10k).
# Not measured yet: books in the real size, about the same as books-data or less.
#
# TREES and HEAVY_LOCKS are necessary: see docs/v1/reports-baseline.md, "Make the data again".
#
# RUNS=5         timed runs after one warm-up run
# WAITS=19       minutes from quiet-request to the first run, for the slots, the
#                build and the load: 9 minutes of work and a reserve fit in TURN
# ONE_WAIT=90    minutes to wait for one slot (books-data, clean, --smoke)
# CASE_WAIT=2    minutes to wait before a case, for the load
# QUIET_WAIT=60  minutes to wait for the quiet-request of another lane to go
# TURN=30        minutes that quiet-request can exist
# SAMPLE=10      seconds between two samples of the memory of books-data (memory.log)
# MOST=4096      MiB; books-data stops when its process has more
# Tests of this script only: LOCKS, GATE, STUB (a program in place of the Go
# binary; it needs its own LOCKS and GATE), LOAD_FILE (a load in place of the
# real one, and cores of others as its second word; only with STUB), BREAK_AT.
#
# Exit: 0 good, 1 a case failed or was not measured, 2 wrong use, 3 data is
# missing, 4 foreign quiet-request, 5 no slot, 6 a second start, 7 the load did
# not fall below 8, 8 too much memory, 130 signal.
set -u

HERE=$(cd "$(dirname "$0")" && pwd)
SCRATCH=${TREES:?set it to the directory with go-bench, books, tinycld/server/form_hosts.json and gate}
REAL_LOCKS=${HEAVY_LOCKS:?set it to the directory in which the work on this machine takes its turns}
REAL_GATE=$SCRATCH/gate
LOCKS=${LOCKS:-$REAL_LOCKS} GATE=${GATE:-$REAL_GATE} STUB=${STUB:-}
RUNS=${RUNS:-5} WAITS=${WAITS:-19} CASE_WAIT=${CASE_WAIT:-2} ONE_WAIT=${ONE_WAIT:-90} QUIET_WAIT=${QUIET_WAIT:-60}
TURN=${TURN:-30} POLL=${POLL:-10} SAMPLE=${SAMPLE:-10} MOST=${MOST:-4096}
CORE=$SCRATCH/go-bench/core/server BOOKS=$SCRATCH/books/server
# The recorder of the corpus is a patch of go-main. go-bench does not have it.
unset REPORTS_CORPUS GOWORK

usage() { sed -n '2,/^set -u/p' "$0" | sed '$d'; exit 2; }
PART=${1:-} SMOKE='' ONLY=. AGAIN='' PROOF='' CHECK=1
[ $# -gt 0 ] && shift
while [ $# -gt 0 ]; do
    case $1 in
        --smoke) SMOKE=1 CHECK='' ;;
        --proof) PROOF=1 ;;
        --only) [ $# -gt 1 ] || usage; ONLY=$2; shift ;;
        --again) [ $# -gt 1 ] || usage; AGAIN=$2; shift ;;
        *) echo "unknown: $1"; exit 2 ;;
    esac
    shift
done
[ -n "$PROOF" ] && SMOKE=1 CHECK=1
case $PART in core | books | books-data | clean) ;; *) usage ;; esac
[ -d "$LOCKS" ] && [ -d "$GATE" ] || { echo "no directory $LOCKS or $GATE"; exit 2; }
if [ -z "$STUB" ] && { [ "$LOCKS" != "$REAL_LOCKS" ] || [ "$GATE" != "$REAL_GATE" ]; }; then
    echo "The Go binary runs only with the real slots: LOCKS and GATE need STUB"; exit 2
fi
if [ -n "$STUB" ] && { [ "$LOCKS" -ef "$REAL_LOCKS" ] || [ "$GATE" -ef "$REAL_GATE" ]; }; then
    echo "STUB needs its own LOCKS and GATE"; exit 2
fi
if [ -z "$STUB" ] && [ -n "${LOAD_FILE:-}" ]; then echo "LOAD_FILE needs STUB"; exit 2; fi

LABEL=${SMOKE:+smoke}
LABEL=${LABEL:-turn}
[ -n "$PROOF" ] && LABEL=proof
[ -n "$STUB" ] && LABEL=stub
DATA=$GATE/books-data${SMOKE:+-smoke}
RUN=$GATE/$PART-$LABEL-$(date +%m%d-%H%M%S)-$$
OUT=$RUN
mkdir -p "$RUN"/{gate,db,statements,log,bin,tmp} || exit 1
# Descriptor 3: a trap can run while a group of commands has its output in a file.
exec 3>&1
say() { echo "$(date +%H:%M:%S) $*" | tee -a "$RUN/script.log" >&3; }

# ---- What this script made, and how it goes away -------------------------
MINE=() PID='' CRITICAL=0 PENDING=0 QUIET_AT=0 IN_USE=0 FAILED=() NOT_MEASURED=() LOUD=() DISTURBED=0

give_back() { # the slots first, then quiet-request
    local i d
    for ((i = ${#MINE[@]} - 1; i >= 0; i--)); do
        d=${MINE[i]}
        rm -f "$d/owner" && rmdir "$d" && say "gave back $(basename "$d")"
    done
    MINE=()
}

# Large data stays: only `clean` deletes it, in a slot.
leave() {
    local code=$?
    trap '' INT TERM HUP
    if [ -n "$PID" ]; then
        kill -9 "$PID" 2>/dev/null
        wait "$PID" 2>/dev/null
    fi
    rm -f "$RUN/test.pid"
    give_back
    rm -rf "${RUN:?}/gate" "${RUN:?}"/again-*/gate
    rmdir "$RUN/tmp" 2>/dev/null
    [ "$IN_USE" = 1 ] && rm -f "$GATE/in-use/pid" && rmdir "$GATE/in-use"
    say "end, exit $code, results in $RUN"
    exit "$code"
}
on_signal() { if [ "$CRITICAL" = 1 ]; then PENDING=1; else exit 130; fi; }
trap leave EXIT
trap on_signal INT TERM HUP

only_one() { # clean must not delete the data of a run in work
    local other
    if ! mkdir "$GATE/in-use" 2>/dev/null; then
        other=$(cat "$GATE/in-use/pid" 2>/dev/null)
        if [ -z "$other" ] || kill -0 "$other" 2>/dev/null; then
            say "STOP: measure.sh runs already (process ${other:-unknown}, $GATE/in-use)."
            exit 6
        fi
    fi
    IN_USE=1
    echo "$$" >"$GATE/in-use/pid"
}

take() { # makes one directory of the locks; a signal waits until it is in MINE
    local got=1
    CRITICAL=1
    if mkdir "$1" 2>/dev/null; then
        MINE+=("$1")
        {
            echo "$$ v1-reports (lane 1c): $2"
            echo "Clean-up, only when process $$ is gone (kill -9 of measure.sh):"
            echo "    [ -f '$RUN/test.pid' ] && kill -9 \$(cat '$RUN/test.pid'); rm -r '$1'"
        } >"$1/owner"
        got=0
    fi
    CRITICAL=0
    [ "$PENDING" = 1 ] && exit 130
    return $got
}

minutes_since() { echo $((($(date +%s) - $1) / 60)); }

foreign_quiet() {
    local d=$LOCKS/quiet-request m
    [ -d "$d" ] || return 1
    for m in ${MINE[@]+"${MINE[@]}"}; do [ "$m" = "$d" ] && return 1; done
    return 0
}

wait_for_quiet() { # the caller holds no slot
    local began; began=$(date +%s)
    foreign_quiet || return 0
    say "wait: quiet-request of another lane"
    while foreign_quiet; do
        if [ "$(minutes_since "$began")" -ge "$QUIET_WAIT" ]; then
            say "STOP: quiet-request of another lane is there for $QUIET_WAIT minutes: $(sed -n 1p "$LOCKS/quiet-request/owner" 2>/dev/null)"
            exit 4
        fi
        sleep "$POLL"
    done
}

take_one() { # one slot, not while another lane has its quiet window
    local s began; began=$(date +%s)
    while :; do
        wait_for_quiet
        for s in 1 2; do
            take "$LOCKS/slot-$s" "$PART of the speed baseline" || continue
            say "took slot-$s"
            foreign_quiet || return 0
            give_back
            continue 2
        done
        if [ "$(minutes_since "$began")" -ge "$ONE_WAIT" ]; then
            say "STOP: no slot is free after $ONE_WAIT minutes."
            exit 5
        fi
        sleep "$POLL"
    done
}

take_turn() {
    local s
    until take "$LOCKS/quiet-request" "speed baseline of the old report engine ($PART), at most $TURN minutes"; do
        wait_for_quiet
    done
    QUIET_AT=$(date +%s)
    say "quiet-request is made; at most $WAITS minutes for the two slots and a load below 8"
    for s in 1 2; do
        until take "$LOCKS/slot-$s" "speed baseline of the old report engine ($PART)"; do
            if [ "$(minutes_since "$QUIET_AT")" -ge "$WAITS" ]; then
                say "STOP: slot-$s is not free after $WAITS minutes. Its owner: $(sed -n 1p "$LOCKS/slot-$s/owner" 2>/dev/null). Nothing was measured."
                exit 5
            fi
            sleep "$POLL"
        done
        say "took slot-$s"
    done
}

load() { # the average of 1 minute
    if [ -n "${LOAD_FILE:-}" ]; then awk '{ print $1 }' "$LOAD_FILE"; else sysctl -n vm.loadavg | awk '{ print $2 }'; fi
}

settle() { # no run before the load is below 8
    local now
    now=$(load)
    say "wait for a load below 8; it is $now"
    until awk -v load="$now" 'BEGIN { exit !(load != "" && load + 0 < 8) }'; do
        if [ "$(minutes_since "$QUIET_AT")" -ge "$WAITS" ]; then
            say "STOP: the load is $now, not below 8, $WAITS minutes after quiet-request. Nothing was measured."
            exit 7
        fi
        sleep "$POLL"
        now=$(load)
    done
    say "start with load $now"
}

programs() { # all programs but the case in work, the most CPU first: pid, CPU, name
    if [ -n "${LOAD_FILE:-}" ]; then cat "$LOAD_FILE.ps" 2>/dev/null; return; fi
    ps -Aro pid=,pcpu=,comm= | awk -v own="${PID:-0}" '$1 != own'
}

# look <before|during|after> <case>: true when the load and the processor cores
# of the others are below the limit.
look() {
    local l o list at limit=8
    l=$(load) list=$(programs) at=$(date +%H:%M:%S)
    o=$(awk '{ sum += $2 } END { printf "%.1f", sum / 100 }' <<<"$list")
    [ -n "$PROOF" ] && [ -s "$RUN/limit" ] && limit=$(cat "$RUN/limit")
    echo "$at $1 $2 load $l others $o" >>"$OUT/load.log"
    awk -v at="$at" -v when="$1" -v name="$2" 'NF && (NR <= 8 || $2 > 50) { pid = $1; cpu = $2; $1 = $2 = ""; sub(/^ +/, ""); printf "%s\t%s\t%s\t%s\t%s\t%s\n", at, name, when, pid, cpu, $0 }' <<<"$list" >>"$OUT/processes.log"
    NOW="load $l, others $o cores, limit $limit"
    awk -v l="$l" -v o="$o" -v limit="$limit" 'BEGIN { exit !(l != "" && l + 0 < limit && o + 0 < limit) }'
}

quiet_before() { # <case>
    local began waits=''; began=$(date +%s)
    until look before "$1"; do
        if [ -n "$SMOKE" ] && foreign_quiet; then say "STOP: quiet-request of another lane"; exit 4; fi
        if turn_is_over || [ "$(minutes_since "$began")" -ge "$CASE_WAIT" ]; then
            say "dropped: $1 ($NOW)"
            return 1
        fi
        [ -n "${waits:-}" ] || say "wait before $1: $NOW"
        waits=1
        sleep "$POLL"
    done
}

LOOKED=0
watch_load() { # <case>
    local now
    now=$(date +%s)
    [ $((now - LOOKED)) -ge 3 ] || return 0
    LOOKED=$now
    look during "$1" || DISTURBED=1
}

# Looks at the memory of the process in work: a sample every SAMPLE seconds.
SAMPLED=0
watch_memory() { # <case>
    local now mib
    now=$(date +%s)
    [ $((now - SAMPLED)) -ge "$SAMPLE" ] || return 0
    SAMPLED=$now
    mib=$(ps -o rss= -p "$PID" | awk '{ print int($1 / 1024) }')
    [ -n "$mib" ] || return 0
    echo "$(date +%H:%M:%S) $1 $mib MiB" >>"$RUN/memory.log"
    [ "$mib" -gt "$MOST" ] || return 0
    say "STOP: $1 has $mib MiB of memory, more than $MOST. The finished databases stay."
    exit 8
}

# ---- The cases: name | directory | test | environment --------------------
CASES=()
add() { if [[ $1 =~ $ONLY ]]; then CASES+=("$1|$2|$3|$4"); fi; }

core_cases() {
    local n i d=$CORE/reports sizes="300 3000 30000" export=48000 screens="50000 500000" ledgers="60 200" excels="${EXCELS:-3000 6000}" refused=48000 limit=60
    if [ -n "$SMOKE" ]; then sizes=300 export=300 screens=300 ledgers=60 excels=300 refused=3000 limit=1; fi
    for n in $sizes; do add "layout-$n" "$d" 'TestBaselineLayout$' "BASELINE_LINES=$n"; done
    for n in $ledgers; do add "ledger-$n" "$d" 'TestBaselineLedger$' "BASELINE_ACCOUNTS=$n"; done
    for n in $sizes; do for i in none date posted-date; do
        add "days-$n-$i" "$d" 'TestBaselineDays$' "BASELINE_LINES=$n BASELINE_INDEX=$i"
    done; done
    add "export-csv-$export" "$d" 'TestBaselineExport$' "BASELINE_LINES=$export BASELINE_FORMATS=csv"
    for n in $excels; do add "export-xlsx-$n" "$d" 'TestBaselineExport$' "BASELINE_LINES=$n BASELINE_FORMATS=xlsx"; done
    # The Excel writer needs the square of the rows: more than 10 minutes for 48,000 (EXCELS=48000 measures it). One run shows the refusal of the server.
    add "export-xlsx-limit" "$d" 'TestBaselineExport$' "BASELINE_LINES=$refused BASELINE_FORMATS=xlsx BASELINE_EXPORT_LIMIT=$limit BASELINE_RUNS=1 BASELINE_WARMUP=0"
    for n in $screens; do add "screen-$n" "$d" 'TestBaselineScreen$' "BASELINE_LINES=$n BASELINE_ACCOUNTS=107"; done
}

books_cases() {
    local n t sizes="S L" books="10k 100k 500k" rows=
    if [ -n "$SMOKE" ]; then sizes=S books=10k rows=BASELINE_ROWS=300; fi
    for n in $books; do
        add "gl-$n" "$BOOKS" "TestGLScale\$/^$n\$" ""
        add "statements-$n" "$BOOKS" "TestStatementsScale\$/^$n\$" ""
    done
    for n in $sizes; do for t in ARAging APAging ExpensesByVendor VendorBalance Form1099; do
        add "$t-$n" "$BOOKS" "Test${t}Scale\$/^$n\$" ""
    done; done
    add audit-log "$BOOKS" 'TestAuditLogScale$' "$rows"
    add inventory "$BOOKS" 'TestInventoryValuationScale$' "$rows"
    add reconcile "$BOOKS" 'TestReconcileLinesScale$' "$rows"
}

# The version of the data: both commits, and a hash of all that differs from them.
version() {
    local t f tests
    tests=$(for t in "$SCRATCH/go-bench" "$SCRATCH/books"; do
        git -C "$t" diff HEAD || exit 1
        git -C "$t" ls-files --others --exclude-standard | while read -r f; do echo "$f"; cat "$t/$f"; done
    done | shasum -a 256 | cut -c1-16)
    echo "core $(git -C "$CORE" rev-parse --short=12 HEAD), books $(git -C "$BOOKS" rev-parse --short=12 HEAD), tests $tests"
}

has_data() { # <case>: complete, and of this version
    [ -s "$DATA/$1/state.json" ] && grep -qF "\"source\": \"$SOURCE\"" "$DATA/$1/state.json"
}

build() { # to a file, from a directory
    if [ -n "$STUB" ]; then cp "$STUB" "$1"; else
        (cd "$2" && go test -p 2 -c -o "$1" .) >"$RUN/log/build.log" 2>&1
    fi || { say "STOP: the test binary does not build: $RUN/log/build.log"; exit 1; }
    say "built the binary"
}

turn_is_over() { [ "$QUIET_AT" -gt 0 ] && [ "$(minutes_since "$QUIET_AT")" -ge "$TURN" ]; }

# run_case <case> <binary> <step> <directory of the saved data> [<text>]: one
# process to its end. The step is all (core), data or timed (books). With a text,
# the process must fail, and its log must have the text.
run_case() {
    local name dir test env began code smoke='' parallel=()
    IFS='|' read -r name dir test env <<<"$1"
    if [ -n "$SMOKE" ]; then smoke="BASELINE_SMOKE=1 GOMEMLIMIT=120MiB" parallel=(-test.parallel 2); fi
    # A smoke has at most 0.2 GB; the limit of Go does not count the memory of SQLite.
    # The process does not wait: its go and its end are there from the start.
    touch "$OUT/gate/$name.go" "$OUT/gate/$name.end"
    began=$(date +%s)
    # $env and $smoke are lists of words
    (cd "$dir" && exec env BASELINE_RUNS="$RUNS" $env $smoke BOOKS_SCALE=1 TMPDIR="$RUN/tmp" BASELINE_DIR="$OUT" BASELINE_ID="$name" \
        BASELINE_STEP="$3" BASELINE_DATA="$4" BASELINE_SOURCE="$SOURCE" BASELINE_MODE="$LABEL" "$2" -test.v -test.timeout 6h \
        ${parallel[@]+"${parallel[@]}"} -test.run "$test") >"$OUT/log/$name.log" 2>&1 3>&- &
    PID=$!
    echo "$PID" >"$RUN/test.pid"
    while kill -0 "$PID" 2>/dev/null; do
        if turn_is_over; then
            kill -9 "$PID"
            say "STOP: the turn is over after $TURN minutes, in the middle of $name"
            break
        fi
        if [ "$3" = data ]; then watch_memory "$name"; elif [ -n "$CHECK" ]; then watch_load "$name"; fi
        if [ "${BREAK_AT:-}" = "$name" ]; then say "BREAK_AT: a failure for the test of the trap"; exit 9; fi
        sleep 0.2
    done
    wait "$PID" 2>/dev/null
    code=$?
    PID=''
    rm -f "$RUN/test.pid"
    if [ -n "${5:-}" ]; then
        if [ "$code" != 0 ] && grep -qF -- "$5" "$OUT/log/$name.log"; then
            say "good: $name was refused ($(($(date +%s) - began)) s): $(grep -m 1 -F -- "$5" "$OUT/log/$name.log" | cut -c1-200)"
            return 0
        fi
    elif [ "$code" = 0 ] && { [ "$3" = data ] && [ -s "$4/state.json" ] || [ "$3" != data ] && [ -s "$OUT/gate/$name.done" ]; }; then
        say "good: $name ($(($(date +%s) - began)) s, peak memory $(cat "$OUT/gate/$name.done"))"
        return 0
    fi
    FAILED+=("$name")
    say "FAILED: $name (exit $code): $OUT/log/$name.log"
    return 1
}

# A changed database must not look like a quick report: the timed step must
# refuse a copy of the smoke data with one index less, and one whose reader has
# no rights. The caller holds the slot.
refusals() {
    local c what copy reader query
    for c in "${CASES[@]}"; do [ "${c%%|*}" = gl-10k ] && break; done
    [ "${c%%|*}" = gl-10k ] || return 0
    reader=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1]))["records"]["reader"]["id"])' "$DATA/gl-10k/state.json")
    for what in index reader; do
        copy=$RUN/tmp/refuse-$what
        query="DROP INDEX idx_books_jlines_account_date; SELECT 1"
        [ $what = reader ] && query="UPDATE org_pkg_access SET access = 'none' WHERE user = '$reader'; SELECT changes()"
        if cp -c -R "$DATA/gl-10k" "$copy" && [ "$(sqlite3 -bail "$copy/pb_data/data.db" "$query" 2>>"$RUN/script.log")" = 1 ]; then
            run_case "refuse-$what|${c#*|}" "$DATA/books.test" timed "$copy" "THE DATA IS NOT GOOD"
        else
            say "FAILED: refuse-$what: the copy was not changed"
            FAILED+=("refuse-$what")
        fi
        rm -rf "${copy:?}"
    done
}

machine() {
    sysctl -n machdep.cpu.brand_string
    echo "$(sysctl -n hw.ncpu) cores ($(sysctl -n hw.perflevel0.physicalcpu) performance, $(sysctl -n hw.perflevel1.physicalcpu) efficiency), $(($(sysctl -n hw.memsize) / 1073741824)) GiB"
    echo "macOS $(sw_vers -productVersion), $(cd "$CORE" && go version)"
    echo "$SOURCE"
    echo "mode $LABEL, $RUNS runs after 1 warm-up run, $(date '+%Y-%m-%d %H:%M %Z')"
}

finish() {
    [ ${#NOT_MEASURED[@]} -gt 0 ] && say "NOT MEASURED, the turn was over: ${NOT_MEASURED[*]}"
    [ ${#LOUD[@]} -gt 0 ] && say "NOT USABLE, the machine was not quiet: ${LOUD[*]}"
    [ ${#FAILED[@]} -gt 0 ] && say "FAILED: ${FAILED[*]}"
    [ ${#NOT_MEASURED[@]} -eq 0 ] && [ ${#LOUD[@]} -eq 0 ] && [ ${#FAILED[@]} -eq 0 ]
    exit
}

# ---- The modes ------------------------------------------------------------
# run_list <binary> <case>...: LOUD gets the cases with no usable numbers.
run_list() {
    local c name bin=$1
    shift
    LOUD=()
    { echo "Before the first case: load $(sysctl -n vm.loadavg)"; ps -Aro pcpu,pid,comm | sed -n '1,8p'; } >>"$OUT/machine.txt"
    for c in "$@"; do
        name=${c%%|*}
        if turn_is_over; then NOT_MEASURED+=("$name"); continue; fi
        if [ -n "$SMOKE" ]; then
            if foreign_quiet; then give_back; take_one; fi
        fi
        if [ -n "$CHECK" ]; then
            DISTURBED=0 LOOKED=0
            quiet_before "$name" || { LOUD+=("$name"); continue; }
        fi
        if [ "$PART" = core ]; then run_case "$c" "$bin" all ''; else run_case "$c" "$bin" timed "$DATA/$name"; fi
        [ -n "$CHECK" ] || continue
        look after "$name" || DISTURBED=1
        if [ "$DISTURBED" = 1 ]; then
            say "not quiet: $name (see load.log)"
            LOUD+=("$name")
        fi
    done
    python3 "$HERE/table.py" "$OUT" >"$OUT/results.md" || FAILED+=("table.py")
    say "table: $OUT/results.md"
}

# The cases with no usable numbers one time again, and each list that is asked for.
repeats() { # <binary>
    local bin=$1 n=0 c name l list left asked
    [ -n "$CHECK" ] || return 0
    [ -n "$AGAIN" ] && echo "$AGAIN" >>"$RUN/again"
    while :; do
        list=() left=() asked=''
        if [ -s "$RUN/again" ]; then
            mv "$RUN/again" "$RUN/again.taken"
            asked=$(paste -sd '|' "$RUN/again.taken")
            rm "$RUN/again.taken"
        fi
        for c in "${CASES[@]}"; do
            name=${c%%|*}
            if [ -n "$asked" ] && [[ $name =~ $asked ]]; then list+=("$c"); continue; fi
            for l in ${LOUD[@]+"${LOUD[@]}"}; do
                [ "$l" = "$name" ] || continue
                if [ $n = 0 ]; then list+=("$c"); else left+=("$name"); fi
            done
        done
        [ ${#list[@]} -gt 0 ] || return 0
        n=$((n + 1))
        OUT=$RUN/again-$n
        mkdir -p "$OUT"/{gate,db,statements,log} || exit 1
        machine >"$OUT/machine.txt"
        say "again ($n): ${#list[@]} cases"
        run_list "$bin" "${list[@]}"
        LOUD+=(${left[@]+"${left[@]}"})
    done
}

timed() { # core or books
    local c bin=$RUN/bin/core.test missing=()
    if [ "$PART" = books ]; then
        bin=$DATA/books.test
        for c in "${CASES[@]}"; do has_data "${c%%|*}" || missing+=("${c%%|*}"); done
        [ -x "$bin" ] && [ "$(cat "$bin.source" 2>/dev/null)" = "$SOURCE" ] || missing+=("the test binary")
        if [ ${#missing[@]} -gt 0 ]; then
            say "STOP: no data of this version ($SOURCE) for: ${missing[*]}. First run: measure.sh books-data${SMOKE:+ --smoke}"
            exit 3
        fi
    fi
    machine >"$RUN/machine.txt" || exit 1
    if [ -n "$SMOKE" ]; then take_one; else wait_for_quiet; take_turn; fi
    if [ "$PART" = core ]; then build "$bin" "$CORE/reports"; fi
    if [ -z "$SMOKE" ]; then settle; fi
    run_list "$bin" "${CASES[@]}"
    repeats "$bin"
    if [ "$PART" = books ] && [ -n "$SMOKE" ] && [ -z "$PROOF" ]; then refusals; fi
    give_back
    finish
}

books_data() {
    local c name todo=()
    mkdir -p "$DATA" || exit 1
    for c in "${CASES[@]}"; do
        name=${c%%|*}
        if has_data "$name"; then say "is there: $name"; else todo+=("$c"); fi
    done
    if [ ${#todo[@]} -eq 0 ]; then say "all data is there"; exit 0; fi
    machine >"$RUN/machine.txt" || exit 1
    take_one
    build "$DATA/books.test" "$BOOKS"
    echo "$SOURCE" >"$DATA/books.test.source"
    for c in "${todo[@]}"; do
        name=${c%%|*}
        if foreign_quiet; then give_back; take_one; fi
        # What a stopped run or another version left. The rename at the end makes a case complete.
        rm -rf "${DATA:?}/$name.part" "${DATA:?}/$name"
        mkdir "$DATA/$name.part" || exit 1
        run_case "$c" "$DATA/books.test" data "$DATA/$name.part" && mv "$DATA/$name.part" "$DATA/$name"
    done
    say "saved data: $(du -sh "$DATA" | cut -f1)"
    give_back
    finish
}

clean() {
    local d began
    take_one
    began=$(date +%s)
    for d in "$GATE/books-data" "$GATE/books-data-smoke" "$GATE"/*/tmp; do
        [ -d "$d" ] || continue
        [ "$d" = "$RUN/tmp" ] && continue
        say "delete $d ($(du -sh "$d" | cut -f1))"
        rm -rf "${d:?}" || FAILED+=("$d")
    done
    say "deleted in $(($(date +%s) - began)) s"
    give_back
    finish
}

# One function, so bash reads the whole script before it starts: an edit of the
# file cannot change a run in work.
main() {
    say "$PART, mode $LABEL, run directory $RUN"
    only_one
    case $PART in
        clean) clean ;;
        core) core_cases ;;
        *) books_cases ;;
    esac
    [ ${#CASES[@]} -gt 0 ] || { say "STOP: no case matches $ONLY"; exit 2; }
    SOURCE=$(version)
    if [ "$PART" = books-data ]; then books_data; else timed; fi
}
main; exit
