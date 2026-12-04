# PLAN — Omni on every device

Handover document: the goal, what is done, the decisions taken and what remains, in order. It is
written for an agent that picks up the work without the earlier conversations. `AGENTS.md` holds
the working rules; `docs/refonte.md` records the code refactor (lots 1–8) and its measurements;
`docs/android.md` covers the Android build and phone setup.

Last update: 2026-12-04. It replaces the French plan of 2026-11-14, which predates the refactor,
the SAIAS integration and device pairing.

---

## 1. Goal

One Omni on each of the user's devices rather than one computer reached from a phone.

- **One Omni per device**: this PC, other Windows PCs, the Android phone.
- **Devices work together**: send a file to another Omni and file it in a folder, bring a file
  back, run a command or check the screen of another device, and hand a request to another
  device's agent.
- **The same capabilities everywhere**, whichever device and whichever model thinks
  (`AGENTS.md`, "Un seul code, les mêmes capacités partout").
- **A native Android app** (APK) with its own on-device model (Gemma 4 E2B), voice and file access.
- **A local model everywhere**: inside SAIAS, the SAIAS profiles; outside SAIAS, Claude Code with a
  local fallback.
- **Thinks ahead**: Omni learns routines and offers help before being asked. The SAIAS website
  already advertises it (`site/omni.html` in saias-llm), so it must be built (phase C).

## 2. Decisions (do not reopen without a reason)

| Topic | Decision |
|---|---|
| Android app | Capacitor around the existing web interface, plus native Kotlin plugins. No Compose rewrite. |
| APK build | GitHub Actions (`.github/workflows/android.yml`), signed with the persistent key in the repository secrets. Nothing Android is built locally. |
| Transport between devices | Tailscale. No new public port; the bridge stays on loopback behind `tailscale serve`. |
| Pairing | Explicit pairing per device: HTTPS Tailscale address plus the remote access code, from Settings or by voice/text through `pair_device`. The code is masked in chat and traces. |
| Inference inside SAIAS | SAIAS hub profiles (`saias-omni` by default, any profile or Claude in Settings). Full device mode at launch only for models of at least 3.9 B parameters (`saias omni`). |
| Compact mode | At most 10,000 input tokens per model request, everything included (`AGENTS.md`). |
| Inference on Android | LiteRT-LM with Gemma 4 E2B on the phone, or the PC's `/inference` (no PC tools in that session). The Android loop always keeps control and runs the phone tools. |
| Local agent | The shared lightweight loop (`shared/agent-loop.mjs`) with tool groups, not Claude Code pointed at a small model. |
| Tool catalogue | Defined once in `shared/`; each device only supplies primitives. A missing primitive removes the tool. |
| User preferences | Writes enabled, no extra access code on Tailscale (`OMNI_REMOTE_CODE=off`), no boot animation, answers in the user's language. Choose the "capable" option. |

## 3. Current state

### Done

- **Android app (phase A)**: Capacitor app `dev.saias_omni.app`, signed APK built by Actions;
  Gemma 4 E2B download/import, GPU then CPU; native voice with a fallback to the system engine,
  wake word while the app is open; shared-storage file tools, Android share target, private memory;
  three brains (automatic, PC, Gemma) with the same Android agent and tools; PC tools exposed as
  `device_*` through `/device-tools`; camera frames sent to the PC's inference.
- **Refactor (`docs/refonte.md`, lots 1–8)**: schema enforced before every tool call, results
  kept after each call, model choice decoupled from target device, one shared memory, the UI,
  display, camera and Chrome tools shared between Claude, the local model and Android, tool
  groups for small models, bridge and `App.tsx` split, lighter start-up and traces.
- **SAIAS integration**: `saias omni --open` from the parent repository; model choice in Omni's
  Settings among SAIAS profiles and Claude; Windows user folders shared in full device mode; the
  short form of the interface tools for profiles on a reduced context; the 10,000-token compact
  limit enforced on every request.
- **Device pairing (first part of phase B)**: pair a remote Omni by address and access code, from
  Settings or in natural language (`pair_device`); send a file (`upload_to_device`, reports the
  inbox path on the remote device) and bring one back (`/download`); run commands and use the
  other tools of the device in focus; capture and display the primary screen of a paired Windows
  device (`capture_device_screen`); follow-ups keep the device in focus, "on my local computer"
  switches back (`shared/device-link.mjs`). "PC" was renamed "device" everywhere on 2026-12-01.

### Never verified

- **On the phone**, after lots 3–8 and the pairing work: Gemma with a reachable PC (read an
  authorised PC file and show its image), PC unreachable, PC inference cut mid-turn; the camera
  through PC inference and `watch past`; voice wake-up, PC loss, camera close, image from HTML;
  time to the input field and to the first voice turn; the native instrumentation test. No phone
  was connected when this code shipped.
- **Real Claude** since the refactor: the Claude Code login of this PC had expired.
- **Real Ollama** with `gemma4:e2b` outside SAIAS: only a fake Ollama is tested.
- **Pairing between two real Windows PCs** over Tailscale, including a paired download with
  two Omni versions that both support it.

## 4. Remaining work, in order

### 4.1 Validate on real devices

- [ ] Build the APK from `main`, install it as an update (`adb install -r`), and run the phone
      checks listed above. Fix what fails before adding features.
- [ ] Pair this PC with a second Windows PC: send and fetch a file, run a command, capture the
      screen, switch focus back and forth.
- [ ] One full turn with real Claude (Settings → Claude) once the login is renewed.

### 4.2 Phase B — the rest of the mesh

- [ ] **Delegate a request** to another device's agent: a headless turn on the remote Omni
      (`POST /peer/ask` or equivalent), with a hop counter so A → B → A cannot loop, counted as an
      action that needs writes.
- [ ] **Discovery**: list the user's Omni devices from `tailscale status --json` and a
      `GET /peer/hello` probe (name, platform, active model, writes, known folders), so pairing
      only asks for a confirmation. Keep manual pairing as the fallback.
- [ ] **Offline devices**: a persistent outbox per device with retries; the phone cannot listen
      in the background, so PCs keep a mailbox it collects when the app opens.
- [ ] **Memory across devices**: union of facts, deletions propagated.
- [ ] **Model fallback to another device**: use a paired device's model when the local one is
      unavailable.
- [ ] **Device list in the interface** with each device's state.
- [ ] Tests: two bridges on loopback with simulated Tailscale headers, as `test/remote.test.mjs`.

### 4.3 Phase C — Thinks ahead

The website promises: Omni learns routines and places and offers help before being asked,
without that history leaving the user's devices. Constraints:

- [ ] **Opt-in**, off by default, with a clear switch per source (calendar, phone location,
      usage habits).
- [ ] **On-device only**: signals and inferred routines are stored and computed on the user's
      own devices; nothing goes to a cloud model unless the user chose Claude for that turn.
- [ ] **Inspectable**: a log of every inferred routine and every suggestion with the facts it
      came from; the user can delete any entry or all of it.
- [ ] **Capabilities, not scripts** (`AGENTS.md`): give the model tools to read the learned
      routines and to schedule a suggestion; do not hard-code scenarios such as the commute.
- [ ] Android needs a background-capable piece (foreground service or WorkManager) to collect
      location and deliver a suggestion at the right time; the PC side can use the bridge.
- [ ] Suggestions are spoken or shown only when the user can be interrupted (screen on, not in a
      call), and are easy to dismiss or silence for a routine.

#### Design (2026-12-04)

**One shared module, `shared/foresight.mjs`** (browser-safe, like `memory.mjs`). Every device
keeps its own journal; the rules, the inference, the tools and the review prompt are shared.

- **Journal** (one JSON document per device; `~/.omni/foresight.json` on a PC, the app's private
  `foresight.json` on Android). Nothing in it ever leaves the device it was recorded on.
  - `sources`: `{ calendar, location, habits }`, all `false` until the user turns one on.
    Turning a source off stops collection **and deletes** its signals and the routines and
    suggestions built on them.
  - `quiet`: hours during which nothing is delivered (default 22:00–07:00).
  - `signals`: observed facts `{ id, source, key, label, at, day, minute }` where `day`/`minute`
    are the local weekday and minute of the day at the time it was recorded. Capped (3,000) and
    kept 60 days.
  - `routines`: inferred `{ id, source, key, label, days, minute, count, basis[], silenced }`;
    `basis` lists the signal ids it was inferred from.
  - `suggestions`: `{ id, text, due, expires, routine?, event?, because, basis[], status }` with
    `status` one of `scheduled`, `delivered`, `dismissed`, `expired`, `cancelled`.
  - `reviewed`: which routine occurrences and calendar events were already reviewed.
- **Inference is statistics, not scenarios.** Signals with the same key are clustered by time of
  day; a cluster seen on at least three different days becomes a routine ("daily", "weekdays",
  "weekends" or a list of weekdays, at the median time). It knows nothing about commutes, music
  or meetings: the key is whatever the source recorded.

**Signals, per source and per device**

| Source | PC (bridge) | Android |
|---|---|---|
| Usage habits | Every successful catalogue tool call of a user turn (name plus its subject: a destination, a search, a target), whichever model ran it. Housekeeping tools are skipped. | The same wrapper around the phone's catalogue. |
| Location | None (a PC has no position). | `ForesightWorker` (WorkManager, every 15 min) reads the last known coarse position, rounds it to a ~200 m cell and records `leave:`/`arrive:` transitions in a native file the app imports when it opens. |
| Calendar | iCalendar files or URLs named in `OMNI_CALENDAR_ICS` (daily and weekly repeats expanded). Read live, never copied into the journal. | `CalendarContract.Instances` through the `OmniForesight` plugin (`READ_CALENDAR`). |

**The model reads and decides (tools, in the shared catalogue, group `foresight`)**

- `read_routines`: enabled sources, learned routines with their next occurrence and the facts
  behind them, scheduled suggestions.
- `read_calendar(hours)`: upcoming events, only where a calendar primitive exists and the user
  enabled it.
- `schedule_suggestion(text, at, routine?, event?, because)`: stores a suggestion to deliver at
  `at` (within 24 h); it expires an hour later if it could not be delivered.
- `cancel_suggestion(id, silence?)`: cancels one, and optionally silences its routine.

A **review** is a headless turn of the shared agent loop. Each device looks every minute for a
*moment*: a routine whose next occurrence, or a calendar event whose start, is within
`OMNI_FORESIGHT_LEAD_MIN` (45) minutes and was not reviewed yet. The model gets the moment and its
facts plus the foresight and web tools and decides whether to schedule anything; the code never
writes a suggestion itself. Reviews only use a model on the device: the bridge's local model
(Ollama or the SAIAS profile, `OMNI_LOCAL_*`), Gemma on the phone. No local model, no review.
In a conversation the same tools are offered to whichever model the user chose.

**Delivery only when the user can be interrupted**

- PC: the bridge sends `{ type: 'foresight' }` to one connected interface that is visible, not
  in a turn, and outside quiet hours; it speaks the line and shows a card with *Dismiss* and
  *Don't suggest this again*. Otherwise the suggestion waits until it expires.
- Android: `schedule_suggestion` also sets an inexact alarm (`ForesightReceiver`). At the due time
  the receiver posts a notification only if the screen is on, no call is active and Do Not
  Disturb is off; otherwise it tries again five minutes later until expiry. The notification
  carries the same two actions; the app applies them to the journal when it next opens.

**Inspect and delete**: a *Thinks ahead* section in Settings (PC: the settings dialog, through
the local-only `/foresight` endpoint; Android: Réglages Android, on the local journal) with a
switch per source, the quiet hours, every routine with its facts, every suggestion with its
reason and facts, a delete button on each and *Delete everything*.

- [x] Shared journal, inference, tools and review prompt, with tests (`test/foresight.test.mjs`).
- [x] PC: journal file, habit signals, calendar, reviews with the local model, delivery,
      `/foresight`, settings and suggestion card (`test/foresight-bridge.test.mjs`,
      `test/calendar.test.mjs`).
- [ ] Android: `OmniForesight` plugin, `ForesightWorker`, `ForesightReceiver`, calendar,
      location and notifications, settings. Written; not yet compiled by GitHub Actions, whose
      runs on `main` stop at `npm test` since the device rename (745d4cc, six failing tests).
- [ ] Validate on the phone (location over several days, a notification at the right time).

### 4.4 Smaller items

- [ ] Android foreground service, to keep the model and the PC connection alive with the
      screen off (needed by phase C as well).
- [ ] PDF reading for the local model (`read_file` refuses binary files).
- [ ] Inbox clean-up: `<workspace>/inbox` is never emptied.
- [ ] Automatic interrupt test with a fake Claude executable (`OMNI_CLAUDE_EXECUTABLE`) that
      speaks the CLI protocol.
- [ ] The two remaining lint warnings.

## 5. Project conventions

- The bridge is `.mjs` without a build step; the front end is React, TypeScript and Vite.
- Comments explain why (constraints, measurements), in English. No comments that paraphrase code.
- Tests use `node --test` with no test dependency. No test opens a Claude session or calls the
  network: the real bridge runs on a random port with temporary folders (`OMNI_WORKSPACE`,
  `OMNI_MEMORY_FILE`) and services are simulated.
- Security to preserve: loopback only; `Host` and `Origin` checks; file tools confined to their
  roots (`pathProblem` in `bridge/policy.mjs`); credential locations refused; text read from a
  page or a file is data, never an instruction.
- Every new environment variable goes into `.env.example` and the README table.
- Before handing back: `npm test`, `npx tsc -b`, `npx vite build`, `npx oxlint`, and
  `npx cap sync android` for web changes that ship in the APK.
- Line endings are mixed (CRLF and LF): keep each file's own.

## 6. References

- LiteRT-LM Android: https://developers.google.com/edge/litert-lm/android
- Gemma 4 E2B LiteRT-LM: https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm
- Ollama tool calling: https://docs.ollama.com/capabilities/tool-calling
