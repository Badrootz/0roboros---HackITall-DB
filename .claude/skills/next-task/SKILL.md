---
name: next-task
description: Pick the user's next task from the "Next up" queue in docs/PLAN.md, claim it for the team and start it. Use when the user asks "what's next?", "what should I do now?", "I'm done, how can I help?", or names a queue item (Q3, Q7…).
---

# Next task

1. `git pull --rebase` (if it conflicts, stop and help resolve — usually just the Status/queue tables: keep every
   role's own lines).
2. Ask the user's role if you don't know it (P1 backend, P2 web/demo/pitch, P3 Android).
3. Read "Next up" in `docs/PLAN.md`. Candidates, in order:
   a. the first open (no 🔨/✅) item owned by their role, skipping 🔗 items whose dependency isn't ✅;
   b. otherwise the first open item owned by **any**;
   c. otherwise offer to split a 🔨 item of another role — name the part they'd take and tell the user to agree it
      with the owner first. Never take over someone's 🔨 item silently.
   d. nothing left → a "Parked" item, or a red-team / test pass.
4. Tell the user in two lines what you picked and its "done when". Once they agree: mark it 🔨 (append
   `(🔨 <role>)` to the item), commit `docs: claim Qx` and push immediately.
5. Do the work, inside the role's own folder (shared contract files only via the `api-contract` skill).
6. When "done when" is met: mark ✅, update the Status table row, commit with the template from CLAUDE.md
   (incl. "For P1/P2/P3:" lines), pull --rebase, push. Then offer the next item.
