#!/bin/bash
# Breaks the plugin on purpose, one change at a time, in a temporary copy, and reports which
# breaks the tests catch. Run from anywhere with: bash tests/mutations.sh
# A break that isn't caught marks a rule no test guards. The project itself is never changed.

set -u
export LC_ALL=C

root=$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")/..
copy=$(mktemp -d) || exit 1
trap 'rm -rf -- "$copy"' EXIT
cp -r -- "$root"/{Format.js,Model.js,Panel.qml,manifest.json,bin,components,i18n,lib,tests} "$copy" || exit 1
cd -- "$copy" || exit 1

caught=0
total=0

run_tests() {
  node --test --test-reporter=tap tests/*.test.js 2>&1
}

# mutate <name> <file> <old text> <new text>
# The old text must appear exactly once, so a break that no longer fits the code is an
# error rather than a false result.
mutate() {
  local name=$1 file=$2 old=$3 new=$4 original rest output
  original=$(<"$file")
  rest=${original/"$old"/}
  if [[ $rest == "$original" || $rest == *"$old"* ]]; then
    printf 'error: "%s" no longer matches exactly one place in %s\n' "$name" "$file" >&2
    exit 1
  fi
  printf '%s\n' "${original/"$old"/"$new"}" > "$file"
  total=$((total + 1))
  if output=$(run_tests); then
    printf 'MISSED  %s\n' "$name"
  else
    caught=$((caught + 1))
    printf 'caught  %s\n' "$name"
    # The tests that failed, to show the break was caught for the right reason.
    sed -n 's/^ *not ok [0-9]* - /          by: /p' <<< "$output"
  fi
  printf '%s\n' "$original" > "$file"
}

if ! output=$(run_tests); then
  printf '%s\nerror: the tests fail before anything is broken\n' "$output" >&2
  exit 1
fi

mutate "parseSample: line cap" Model.js \
  $'i < lines.length && i < MAX_SAMPLE_LINES; i++) {\n    var parts' $'i < lines.length; i++) {\n    var parts'
mutate "parseSample: field cap" Model.js 'parts.slice(1, 1 + MAX_FIELDS)' 'parts.slice(1)'
mutate "tempC: range" Model.js 'c > -40 && c < 150 ? c : NaN' 'c'
mutate "reading: negative uptime" Model.js 'if (up >= 0) r.uptimeSec = up' 'r.uptimeSec = up'
mutate "reading: core limit" Model.js 'c >= 1 && c <= 4096' 'c >= 1'
mutate "reading: load limit" Model.js 'l >= 0 && l < 100000' 'l >= 0'
mutate "reading: CPU delta guard" Model.js 'total > prevCpu.total' 'true'
mutate "parseProcs: empty name" Model.js 'if (name === "") continue' ''
mutate "parseProcs: line cap" Model.js 'i < lines.length && i < MAX_PROCS + 1 && out' 'i < lines.length && out'
mutate "level: warm threshold" Model.js 'fraction >= 0.75' 'fraction >= 0.79'
mutate "translation: killForceConfirm" i18n/en.json '"killForceConfirm"' '"xkillForceConfirm"'
mutate "translation: killGone" i18n/en.json '"killGone"' '"xkillGone"'
mutate "translation: gpuAsleep" i18n/en.json '"gpuAsleep"' '"xgpuAsleep"'
mutate "groupName: name filled in last" Format.js \
  '.replace(/%2/g, fx.num(row.count)).arg(row.name)' '.arg(row.name).arg(fx.num(row.count))'
mutate "stop dialog: name filled in last" Panel.qml \
  '.replace(/%2/g, Commons.I18n.formatNumber(killer.target.members.length)).arg(killer.target.name)' \
  '.arg(killer.target.name).arg(Commons.I18n.formatNumber(killer.target.members.length))'
mutate "gpu_temp: nvidia-smi timeout" lib/sample.sh 'timeout 2 nvidia-smi' 'nvidia-smi'
# shellcheck disable=SC2016 # The break is literal text, not something to expand here.
mutate "is_killable: ownership" lib/processes.sh '[[ -O /proc/$1 ]] || return 1' ''
mutate "top_procs: 4000 processes" lib/processes.sh 'n < 4000' 'n < 400000'
# shellcheck disable=SC2016
mutate "top_procs: toprc isolation" lib/processes.sh 'HOME=$cfg XDG_CONFIG_HOME=$cfg top' 'top'
mutate "is_protected: GNOME keyring" lib/processes.sh ' | gnome-keyring-d' ''
mutate "is_protected: Xwayland" lib/processes.sh ' | Xwayland' ''
mutate "is_protected: D-Bus" lib/processes.sh ' | dbus-*' ''
mutate "is_protected: PipeWire" lib/processes.sh 'pipewire* | ' ''
mutate "is_protected: systemd" lib/processes.sh ' | systemd' ''
mutate "is_protected: (sd-pam)" lib/processes.sh ' | "(sd-pam)"' ''
mutate "is_protected: UWSM" lib/processes.sh ' | uwsm*' ''
mutate "is_protected: WirePlumber" lib/processes.sh ' | wireplumber' ''
mutate "is_protected: desktop portals" lib/processes.sh ' | xdg-desktop-por*' ''
mutate "is_protected: D-Bus wildcard" lib/processes.sh 'dbus-*' 'dbus-broker'
mutate "is_protected: PipeWire wildcard" lib/processes.sh 'pipewire*' 'pipewire'

printf '\n%d of %d breaks caught\n' "$caught" "$total"
