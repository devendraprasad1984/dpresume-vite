#!/usr/bin/env bash
# One-shot setup + demo run. Usage: ./run.sh            (demo questions)
#                                   ./run.sh "question"  (single question)
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  if command -v uv >/dev/null 2>&1; then
    uv venv --python 3.12 .venv
    uv pip install --python .venv/bin/python -r requirements.txt
  else
    python3.12 -m venv .venv
    .venv/bin/pip install -r requirements.txt
  fi
fi

[ -f .env ] || { echo "Create .env first: cp .env.example .env  (then add your keys)"; exit 1; }

if [ $# -gt 0 ]; then
  .venv/bin/python rag_router.py "$@"
else
  .venv/bin/python rag_router.py --demo --json
fi
