#!/usr/bin/env bash
# again.sh <time> <command ...>: runs the command, and once more if it fails or is not done within that time.
# On 23 December 2026 one of the six parts of a Europe run hung for the 45 minutes its job had, and the run never came out.
# A part takes three to eight minutes. What hung prints where it was (SIGABRT with Python's faulthandler) before it is stopped.
limit=$1; shift
export PYTHONFAULTHANDLER=1
for n in 1 2; do
  timeout -s ABRT -k 30 "$limit" "$@" && exit 0
  code=$?
  echo "::warning::attempt $n ended with $code (124: not done within $limit)"
done
exit 1
