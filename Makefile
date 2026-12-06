PYTHON ?= python3
VENV := backend/.venv
PY := $(VENV)/bin/python
MODEL := frontend/public/models/hand_landmarker.task
MODEL_URL := https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
DEPS := $(VENV)/.installed frontend/node_modules/.installed $(MODEL)

.PHONY: setup dev backend frontend test demo share tunnel bot stage-bot clean mobile android reset-demo demo-degrade demo-restore

# First `make dev` installs everything automatically; later runs skip it.
setup: $(DEPS)

$(VENV)/.installed: backend/requirements.txt
	@$(PYTHON) -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else "Need Python 3.11+ -> brew install python@3.12, then: make dev PYTHON=python3.12")'
	$(PYTHON) -m venv $(VENV)
	$(PY) -m pip install -q --upgrade pip
	$(PY) -m pip install -q -r backend/requirements.txt
	@touch $@

frontend/node_modules/.installed: frontend/package.json
	cd frontend && npm install
	@touch $@

$(MODEL):         # hand-tracking model (~8 MB), served locally so the demo works on bad Wi-Fi
	@mkdir -p $(dir $@)
	@curl -fsSL -o $@ $(MODEL_URL) || (rm -f $@; echo "!! model download failed - the app will fetch it from Google at runtime")

dev: $(DEPS)      ## backend :8000 + frontend :5173 with hot reload
	@trap 'kill 0' INT; $(MAKE) -s backend & $(MAKE) -s frontend & wait

backend: $(VENV)/.installed
	cd backend && .venv/bin/uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

frontend: frontend/node_modules/.installed
	cd frontend && npm run dev

test: $(DEPS)
	cd backend && .venv/bin/pytest -q
	cd frontend && npm run build

reset-demo: $(VENV)/.installed   ## clean /judge: backup + wipe the DB, seed demo data. DEVICE=d_xxx keeps the demo phone (stays logged in) as "Ana"
	cd backend && .venv/bin/python -m scripts.seed_demo --reset $(if $(DEVICE),--device $(DEVICE))

demo-degrade: $(VENV)/.installed   ## demo: DEVICE=d_xxx gets mocked GPS today (one real risk signal) -> Edy allow becomes step_up. Undo: make demo-restore DEVICE=d_xxx
	$(if $(DEVICE),,$(error DEVICE=d_xxx is required))cd backend && .venv/bin/python -m scripts.demo_degrade --device $(DEVICE)

demo-restore: $(VENV)/.installed   ## undo demo-degrade: DEVICE=d_xxx back to no mocked GPS (only that device, nothing else changes)
	$(if $(DEVICE),,$(error DEVICE=d_xxx is required))cd backend && .venv/bin/python -m scripts.demo_degrade --device $(DEVICE) --restore

demo: $(DEPS)     ## build frontend, serve everything from :8000 (one URL)
	cd frontend && npm run build
	cd backend && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

share: $(DEPS)    ## stable public HTTPS URL (Tailscale Funnel) -> build web + backend :8000. Ctrl-C stops both
	@command -v tailscale >/dev/null || { echo "!! Tailscale CLI missing - see README, Setup -> Shared URL"; exit 1; }
	@test -s $(MODEL) && test -d frontend/public/mediapipe/wasm || { echo "!! hand model or mediapipe wasm missing (must be served locally): cd frontend && npm install, then make setup"; exit 1; }
	cd frontend && npm run build
	tailscale funnel --bg 8000 >/dev/null
	@echo; echo "  Shared URL:  https://$$(tailscale status --json | $(PY) -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"; echo
	@# caffeinate: no idle/system sleep while serving (closing the lid still sleeps unless on power + external display)
	@trap 'tailscale funnel --https=443 off >/dev/null 2>&1; echo "funnel off"' INT TERM EXIT; \
	cd backend && caffeinate -is .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000

tunnel:           ## public HTTPS URL for phones (sensors + mic need HTTPS). PORT=8000 for demo mode
	cloudflared tunnel --url http://localhost:$(or $(PORT),5173)

bot: $(VENV)/.installed   ## naive API bot against the local backend
	$(PY) bots/api_bot.py

stage-bot: $(VENV)/.installed   ## on stage: a bot "sends" EUR 4000, sure it won (tarpit) -> then show /judge. TRUTH=1 prints what really happened
	$(PY) bots/stage_bot.py $(if $(TRUTH),--truth)

mobile/node_modules/.installed: mobile/package.json
	cd mobile && npm install
	@touch $@

mobile: mobile/node_modules/.installed   ## Metro for the Android app (app must be installed: make android)
	cd mobile && npm start

android: mobile/node_modules/.installed  ## build + install the dev app on the USB-connected Android phone
	cd mobile && npx expo run:android

clean:            ## remove installed deps (then make dev reinstalls)
	rm -rf $(VENV) frontend/node_modules frontend/dist frontend/public/mediapipe frontend/public/models mobile/node_modules
