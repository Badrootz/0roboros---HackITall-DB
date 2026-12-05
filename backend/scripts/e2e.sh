#!/bin/bash
# End-to-end QR flow against a running backend (run from the repo root).
# Usage: backend/scripts/e2e.sh [base_url]   (default http://localhost:8000)
B=${1:-http://localhost:8000}; H='Content-Type: application/json'
PY=backend/.venv/bin/python
j(){ $PY -c "import sys,json;print(json.load(sys.stdin)$1)"; }
show(){ echo; echo "### $*"; }
bot_body(){ (cd backend && .venv/bin/python -c "
import json,sys
from tests.sim_tilt_ball import simulate
print(json.dumps({'challenge_id':'$1','session_id':'$2','telemetry':[e.model_dump() for e in simulate($3,'$4',rng_seed=1)]}))"); }

show "1. register bot phone"
R=$(curl -s -X POST $B/api/devices -H "$H" -d '{"platform":"android","model":"Bot emulator"}'); echo "$R"
TOK=$(echo "$R" | j "['device_token']"); A="Authorization: Bearer $TOK"
show "2. bank creates session"
R=$(curl -s -X POST $B/api/sessions -H "$H" -d '{"site":"lumen-bank","action":"transfer","amount":500}'); echo "$R"
SID=$(echo "$R" | j "['session_id']")
show "3. status (bank polls)"; curl -s $B/api/sessions/$SID
show "4. app claims"; curl -s -X POST $B/api/sessions/$SID/claim -H "$A"
show "5. status"; curl -s $B/api/sessions/$SID
show "6. second claim (other device) -> expect 409"
T2=$(curl -s -X POST $B/api/devices -H "$H" -d '{"platform":"android","model":"Pixel 7"}' | j "['device_token']")
curl -s -w " [HTTP %{http_code}]" -X POST $B/api/sessions/$SID/claim -H "Authorization: Bearer $T2"
show "7. game gets challenge for session"
R=$(curl -s "$B/api/challenge?session=$SID" -H "$A"); echo "$R"
CID=$(echo "$R" | j "['id']"); SEED=$(echo "$R" | j "['seed']")
show "8. verify with BOT telemetry (perfect PD controller from sim_tilt_ball.py)"
BODY=$(mktemp); trap 'rm -f $BODY' EXIT
bot_body $CID $SID $SEED bot > $BODY
curl -s -X POST $B/api/verify -H "$H" -H "$A" --data @$BODY   # session mode: only {"ok":true}
show "9. what the bank PAGE (and the bot) sees"; curl -s $B/api/sessions/$SID
show "9b. what the bank SERVER learns (siteverify, dev key)"
curl -s -X POST $B/api/siteverify -H "$H" -H "Authorization: Bearer ${SITE_SECRET:-dev-only-lumen-secret}" -d "{\"session_id\":\"$SID\"}"
show "9c. bank server transfer"
curl -s -X POST $B/demo-bank/transfer -H "$H" -d "{\"session_id\":\"$SID\",\"amount\":500}"
show "10. signals"
curl -s -X POST $B/api/signals/location -H "$H" -H "Authorization: Bearer $T2" -d '{"day":"2026-12-05","samples":40,"places":3,"regularity":0.8,"moving_minutes":95,"night_home":true,"mocked_samples":0}'; echo
curl -s -X POST $B/api/signals/ble -H "$H" -H "Authorization: Bearer $T2" -d '{"contacts":[{"peer_id":"r_abc","seen_at":"2026-12-05T10:00:00Z","rssi":-60}]}'; echo
curl -s -X POST $B/api/signals/rotating-id -H "$H" -H "Authorization: Bearer $T2" -d '{"rotating_id":"r_me","valid_from":"2026-12-05T10:00:00Z"}'; echo
curl -s -w " [HTTP %{http_code}]" -X POST $B/api/signals/ble -H "$H" -H "Authorization: Bearer wrong" -d '{"contacts":[]}'
show "11. judge (the only place that sees the truth)"
curl -s $B/api/judge/devices | $PY -m json.tool
