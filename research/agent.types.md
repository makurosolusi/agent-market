# Agent run types: industry survey and a type model for claude-manager

Date: 2026-12-02. Author: wkr-rnd-agent-types-274. Scope: research only. Items marked **(unverified)** come from secondary sources (vendor blogs) and were not checked against the vendor's own docs.

## 1. Run types in the industry (Dec 2026)

| Run type | What it is | Who offers it (evidence) |
|---|---|---|
| One-shot task | Delegate once, agent works, reports | Claude Code subagents and `claude -p` ([headless](https://code.claude.com/docs/en/headless.md)); every product below |
| Looping / until-done | Keep taking turns until a verifiable condition holds | Claude Code `/goal` (a small model evaluates the condition after every turn; stops on met, impossible, or unrecoverable error; works with `claude -p "/goal ..."`) [docs](https://code.claude.com/docs/en/goal). Also Stop hooks. LangGraph graph cycles (unverified detail) |
| Interval polling loop | Re-run a prompt every N minutes inside a session | Claude Code `/loop` and `CronCreate/CronList/CronDelete` [docs](https://code.claude.com/docs/en/scheduled-tasks) |
| Scheduled ("routines") | Cron-like runs that do not need an open session | Claude Code cloud scheduled tasks (formerly Routines, research preview) and Desktop scheduled tasks [docs](https://code.claude.com/docs/en/routines). Codex automations on recurring schedules and Devin schedules (unverified, [roundup](https://amux.io/guides/background-agents-compared/)) |
| Event-triggered | Webhook, repo event, alert starts a run | Claude Code scheduled tasks: API `/fire` endpoint with bearer token and GitHub PR/release triggers; Channels push CI/webhook/chat events into a live session [docs](https://code.claude.com/docs/en/channels). Cursor automations (schedules, repo events, Slack, Linear, PagerDuty, webhooks) and Devin (GitHub, GitLab, PagerDuty, webhooks) (unverified, [source](https://www.metacto.com/blogs/background-agents-ktlo-autonomous)). GitHub Copilot coding agent: issue assigned, draft PR (unverified) |
| Long-running background / monitor | Detached process, watch and stream | Claude Code background sessions (`claude --bg`, `claude agents`, `attach/logs/stop`) [docs](https://code.claude.com/docs/en/agent-view); Monitor tool (script output lines wake Claude, avoids polling). Cursor cloud agents, Devin (unverified) |
| Conversational / chat | Agent lives in a chat, answers over time | Claude Code Channels (Telegram, Discord, iMessage), Remote Control; Claude Tag in Slack |
| Human-in-the-loop approval | Run pauses, state saved, owner approves, run resumes | LangGraph `interrupt()` + `Command(resume=...)`, state checkpointed, waits indefinitely [docs](https://docs.langchain.com/oss/python/langgraph/interrupts). Claude Code permission prompts, Channels permission relay, "Needs input" state in agent view |
| Team / pipeline | Orchestrator plus workers, or fixed multi-step flow | Claude Code subagents/agent teams; CrewAI Flows and n8n/Zapier agent workflows (not researched in depth, **unverified**) |

Takeaway: the industry has converged on a small set of axes, not many "types". What starts a run: **now / time / event / condition-not-yet-met**. What ends it: **done / condition / budget / expiry / owner**. Where it runs: **session / background local / cloud**.

## 2. What Claude Code gives natively, and what claude-manager must add

Native (verified in docs fetched today):
- `/loop`: fixed interval (`s/m/h/d`, rounded to cron's 1-minute grain), or self-paced (Claude picks 1 min to 1 hour each iteration; `ScheduleWakeup` with `stop: true` ends it). Session-scoped, max 50 tasks per session, recurring tasks auto-expire after 30 days (7 days before v2.1.330), fires only while idle, no catch-up for missed fires, jitter up to 30 min. `CLAUDE_CODE_DISABLE_CRON=1` turns it off. [docs](https://code.claude.com/docs/en/scheduled-tasks)
- `/goal`: condition up to 4,000 chars; "or stop after 20 turns" is just text the evaluator judges, not a hard cap. Evaluator tokens billed extra. [docs](https://code.claude.com/docs/en/goal)
- Cloud scheduled tasks (research preview): schedule, API (`POST .../fire`, beta header `experimental-cc-routine-2026-04-01`, freeform `text` wrapped as untrusted payload), GitHub PR/release triggers. Limits: 100 scheduled runs/hour per account, 30/hour per task for Run-now+API fires, GitHub events capped hourly; minimum interval 1 hour; fresh clone, no local files; pushes to `claude/` branches. API fires are claude.ai-only, not Platform API. [docs](https://code.claude.com/docs/en/routines)
- Desktop scheduled tasks (local files, machine must be on, 1 minute min when Claude sets it). Background sessions (`claude --bg`, own git worktree, idle sessions stopped after about 1 hour unless pinned). Channels (preview, allowlisted plugins only, needs a live session). Hooks and `claude -p`/Agent SDK for custom runs.
- Gaps for us: all native scheduling is per-account/per-session, not visible in one place across managers, has no owner-level budget cap per recurring run, no "no overlapping runs" guarantee beyond "fires when idle", and loops die with the session or process.

claude-manager building blocks already in the repo (read briefly):
- `src/host/host.wiring.ts`: a set of `setInterval` ticks (stall, idle reap, reminders, vault copy). This is the natural place for one more tick: `agentTick`.
- `src/reminders/*`: persistent reminders with `due` ISO time or `next-session`, status `open/snoozed/done`, history log. `autopilot.wake.ts` already turns a due project reminder into a wake turn sent to the manager (`reminderWakeText`). This is effectively a one-shot schedule.
- `src/events/events.log.ts`: append-only `events.jsonl` with fixed templates (`reminder.due`, `budget.level`, `autopilot.recovered`...) that managers are told about at session start. New kinds like `run.started/finished/failed/paused` fit here.
- `src/host/autopilot.wake.ts`: boot wake, crash-loop cool-down (1h, max 3/day), per-day counters (in memory). Reusable pattern for "pause on repeated errors".
- `src/host/workers.*` + `WorkerView`: workers have status, `startedAt`, `endedAt`, `result`, stall detection, pause/stop by owner or manager. A run of a typed agent can be a normal worker with extra metadata.
- `host.budget.ts` / `src/budget`: budget levels already pause managers; a per-agent cap can reuse it.
- `chat.argv.ts` already knows `-p`; the host can start headless runs.

What claude-manager must add: a store of agent definitions (type + params), a scheduler tick that decides "due", a run ledger (one JSONL line per run, like reminders history), an overlap guard, budget and run-count counters, a delivery path to tell the manager, and UI rows. Everything else exists.

## 3. Proposed type model

Agent metadata (alongside role/prompt) gets one field, `type`, plus a `run` block. Default `task` keeps today's behaviour, so nothing existing changes.

```
type: task | loop | schedule | trigger | monitor
run:
  # common (all non-task types)
  maxRuns: number            # hard cap, required for loop/trigger; default 20
  budgetCapUsd: number       # per run AND per day; default small, owner-raisable
  maxRuntimeMin: number      # per run wall clock; default 30
  onError: pause             # pause after N consecutive failures (default 2), emit event
  overlap: skip              # never start a run while the last is running (skip, not queue)
  expiresAt: ISO             # default now + 7 days, owner can extend (mirrors Claude Code's 30-day bound)
  # type-specific
  loop:     { until: "<verifiable condition text>", checkCmd?: "<shell, exit 0 = done>", maxTurns, interval? }
  schedule: { cron | every: "15m", tz, catchUp: none }
  trigger:  { on: reminder | file-change | git-push | ci-failure | webhook, filter, debounceSec, maxPerHour }
  monitor:  { watch: "<script or path>", wakeOn: "<line pattern>", idleTimeoutMin }
```

Semantics:
- `task`: delegate once (today).
- `loop`: repeats turns until `checkCmd` exits 0 (preferred, deterministic) or the evaluator says done; stops at `maxTurns`/budget. Models `/goal`; prefer a shell check over an LLM judge to avoid evaluator cost.
- `schedule`: cron/interval. Missed fires are skipped, not replayed (same as Claude Code). Each fire is a fresh worker with a short brief plus a pointer to the last run's result (avoid stale state: pass facts, not the whole old transcript).
- `trigger`: event kinds go through the existing `events.jsonl` bus, so file/git/CI/webhook sources only need to append an event. A webhook receiver should be local-only (127.0.0.1) with a per-agent bearer token, and payload text delivered labelled as untrusted data (Claude Code does the same with `<routine-fire-payload>`).
- `monitor`: long-lived watcher; wakes a worker only when a line matches. Cheapest type, because no model runs while idle.

Safety defaults: caps on, `overlap: skip`, auto-pause after 2 consecutive failures, expiry 7 days, `maxPerHour` on triggers, no push/deploy from unattended runs (inherits the existing permission matrix), runs hold no secrets beyond the agent's grants, every run logged. Owner can see (UI) and stop (stop button, same path as worker stop) at any time; budget-paused managers stay paused.

UI: a "Runs" section on the manager page and Home. Row per typed agent: type badge, next run / last run, status (active, paused:error, paused:budget, expired), spend today, buttons Pause, Run now, Stop, Extend. Per run: a worker row with `result`.

Telling the manager: three channels, all existing. (1) `events.jsonl` entries (`run.finished`, `run.failed`, `run.paused`), heard at session start. (2) A wake turn like `reminderWakeText`, marked as the app's, never an owner order: `[claude-manager] Run 12 of agent X finished: <masked result, 500 chars>`. (3) The worker result via the normal worker report. Fired content that came from outside (webhook text) is always marked untrusted.

## 4. Risks and v1 recommendation

Risks:
- Runaway cost: a loop or a noisy trigger multiplies spend. Mitigate with hard `maxRuns`, per-run and per-day budget caps, `maxPerHour`, `overlap: skip`. Note `/goal` turn limits are only prose, so enforce caps in the host, not in the prompt.
- Infinite or useless loops: a goal that cannot be met. Require a measurable `until`, a `maxTurns`, and stop on no-progress (Claude Code stops after several turns without tool use).
- Stale state: scheduled runs reuse old context. Give each run a fresh worker; carry only a short "last result" note.
- Prompt injection through triggers (webhook text, PR bodies, CI logs): label as untrusted, never let it grant permissions or count as owner approval.
- Forgotten agents: expiry plus a visible list; Claude Code expires recurring tasks at 30 days for the same reason.
- Host restarts and missed fires: persist state on disk (not in memory like the current per-day counters), no catch-up replay.
- Rate limits of the subscription: many parallel unattended runs share one quota; cap concurrent runs globally.
- Market note: cloud routines and API fires are claude.ai account features and the `/fire` endpoint is not a Platform API, so an online agent-market cannot build on them; it needs its own scheduler.

Recommended v1 (smallest useful subset):
1. `task` (exists).
2. `schedule` with `every`/cron, backed by one host tick, reusing the reminders store shape (a reminder that re-arms itself) plus the run ledger and the three safety defaults (caps, overlap skip, pause on 2 failures).
3. `loop` with `checkCmd` (exit 0) and `maxTurns`, run as a worker, no LLM evaluator in v1.
Later: `trigger` (start with `reminder` and `git-push`/`ci-failure` via the events bus; webhook after a local receiver and token model), then `monitor`. Human approval steps are already covered by the existing approvals/policy flow; do not add a separate type. Team/pipeline stays a manager behaviour, not an agent type.

Open questions for the owner: per-agent daily budget default; whether unattended runs may ever push; whether the market should expose `schedule` and `trigger` to buyers (billing and abuse implications).
