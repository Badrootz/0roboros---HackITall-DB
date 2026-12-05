#!/usr/bin/env bash
# PostToolUse: auto-format the file Claude just edited (format only, no lint autofix — it would
# delete imports Claude adds before using them). Never blocks (always exit 0).
# Works on Mac/Linux and Windows (Git Bash): python3 or python, venv bin/ or Scripts/.
root="${CLAUDE_PROJECT_DIR:-$(pwd)}"
py=$(command -v python3 || command -v python) || exit 0
file=$("$py" -c 'import json,sys; print(json.load(sys.stdin).get("tool_input",{}).get("file_path",""))' 2>/dev/null)
[ -f "$file" ] || exit 0
file="${file//\\//}"  # Windows backslashes -> slashes
root="${root//\\//}"

case "$file" in
  *.py)
    ruff=""
    for c in "$root/backend/.venv/bin/ruff" "$root/backend/.venv/Scripts/ruff.exe"; do [ -x "$c" ] && ruff="$c"; done
    [ -n "$ruff" ] || ruff=$(command -v ruff)
    [ -n "$ruff" ] && "$ruff" format --quiet "$file" --config "$root/backend/pyproject.toml" ;;
  */frontend/*.ts|*/frontend/*.tsx|*/frontend/*.css|*/frontend/*.json)
    p="$root/frontend/node_modules/.bin/prettier"
    [ -x "$p" ] && "$p" --write --log-level silent "$file" ;;
  */mobile/*.ts|*/mobile/*.tsx|*/mobile/*.json)
    p="$root/mobile/node_modules/.bin/prettier"
    [ -x "$p" ] && "$p" --write --log-level silent "$file" ;;
esac
exit 0
