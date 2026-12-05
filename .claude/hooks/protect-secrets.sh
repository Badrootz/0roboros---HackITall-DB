#!/usr/bin/env bash
# PreToolUse: block Claude from editing secret files. Exit 2 = block, stderr goes back to Claude.
py=$(command -v python3 || command -v python) || exit 0
file=$("$py" -c 'import json,sys; print(json.load(sys.stdin).get("tool_input",{}).get("file_path",""))' 2>/dev/null)
name=$(basename "${file//\\//}")

case "$name" in
  .env.example) exit 0 ;;
  .env|.env.*|*.pem|*.key|*.jks|*.keystore|credentials*.json|google-services.json|*secret*)
    echo "Blocked: '$name' looks like a secrets file. Ask the user to edit it themselves." >&2
    exit 2 ;;
esac
exit 0
