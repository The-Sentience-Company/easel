# Listening — `easel await` mechanics and failure modes

```
easel await <key> [--agent ID] [--ack N]
```

Blocks until real feedback, cancel, or board end — it re-attaches across long-poll timeouts and daemon restarts, so run it once and stop polling (leave `--timeout-s` out: it sizes one poll window, never the overall wait). Annotations, widget clicks, and chat ride the same stream; answer chat with `easel reply <key> "msg" --agent ID`.

- **Background it as a harness-tracked command** (`run_in_background: true`) — its exit wakes you to read the batch. A shell `&`/`nohup` launch exits into a file no one reads.
- **Relaunch once after each publish** — publishing with your own agent ID drops your parked listener (`dropped: true`, exit 0, expected).
- **A killed listener is a non-event**: relaunch the identical bare await in one call and say nothing — the cursor is server-side, nothing was lost. If it's killed instantly twice running, see "Fallback when relaunches die instantly" below.
- **Ack what you've handled**: relaunch with `--ack <upto>` from the batch you just applied, or the backlog re-delivers and you answer the same annotations twice.
- **After `/clear` or a handoff, leave the previous session's listener parked**: it stays attached under the board's agent ID and its completion notification still reaches you (it names the old session's task directory). Your first publish drops it; relaunch then with `--ack` through the last item the previous session already handled. **Do not probe it with `pgrep`, `ls` or `TaskOutput`.**
- **`--agent` IDs are workspace-scoped and durable** — worktree basename + callsign (`my-project-a3:a3`); a bare callsign collides with other workspaces. A NEW ID replays the board's whole history. A handoff that names live boards must name the agent ID they were listened on and the last item handled.
- **Refer to feedback by chip ID (A1, A2 …), never internal item ids** — the chips are what the user sees. Derivation: "Chip IDs" below.
- **An answer given in prose is still an answer.** When the reader states a decision plainly — in board chat, in an annotation, or in the session itself — record it and act on it. Never hold a decision open waiting for the matching widget click, and never re-ask what they already answered; the widget is one way to answer, not the only one.

## Why a killed listener costs nothing

The harness kills its own tracked background commands — SIGKILL to the shell it tracks, so no wrapper, trap, or retry loop survives it, and nothing you write prevents the wakeup. `<status>killed</status>` is distinct from `completed`: the await never delivered, and the cursor is server-side, so nothing was lost. What you control is the recovery cost: re-run the identical await (same `--agent`, same `--ack`) in one call and stop. Reading the empty output file, checking `easel status`, and narrating the recovery is four turns against a full context for zero information. Launch the bare command — a `cd dir && easel await` prefix has gotten the relaunch killed where the bare form survived.

## Fallback when relaunches die instantly

If the same await is killed instantly two relaunches running (some harness setups kill tracked processes at every turn boundary), stop relaunching: poll `easel feedback <key> --since N` on a timer instead, and treat a grown `upto` as the wake signal. Cost of the fallback: the board shows no "agent waiting" badge while no await is parked. Never reach for a trap/supervisor wrapper — it does not survive the SIGKILL and hides the real state.

## Cursor semantics

The server keeps one cursor per agent ID. The same ID always resumes with exactly the unacked backlog — a re-run re-delivers it (so `--ack <upto>` what you already handled, or you'll answer the same annotations twice), and a newer await from the same ID supersedes the old one (`superseded: true`, exit 0). A NEW ID starts at cursor 0 and replays the board's entire feedback history — ack the replay if that's not wanted. `easel feedback <key> --since N` browses without touching any cursor. Publishing with your own agent ID drops your parked listener on that board (`dropped: true`, exit 0 — expected); relaunch once after each publish, and never pre-emptively relaunch one that hasn't fired.

## Placing an annotation: anchor context

Anchors carry `context` — `{heading, card, nth, of}`, computed from the annotated round — so when the same text repeats across sections (four tables with an identical header), read `context.heading` and `nth/of` to place the feedback instead of guessing from `excerpt`.

## Pasted images

An annotation with `images` carries screenshots the reader pasted into the comment — absolute file paths. Open each one (the Read tool shows images) before answering; the comment often only makes sense against the picture, and may be empty.

## Notes sent by a button

The note box has a row of buttons above its comment field: "Explain this", "Show the evidence" and "Draw this", or the ones a setup lists under `noteButtons` in its `config.json`. A click queues an ordinary annotation whose `comment` is that button's text; words the reader typed themselves follow it after a blank line. Act on the `comment` as if the reader had typed it. A built-in button's text is the whole instruction; a setup's own button can send a short text that the setup's rules define, such as the name of a skill.

## Chip IDs — how to refer to feedback

The board UI labels each annotated anchor with a two-character chip (A1, A2, … A9, B1, …) — that is what the user sees, so "your A2" is meaningful and "item 816" is not. Every anchored item in the await/feedback JSON carries it as `"chip"`, right after `id`; two comments on the same anchor share one chip, each island pin (`anchor.x`/`anchor.y` present) is its own, and widget clicks and chat have none. Never derive it from id order yourself — the daemon numbers the whole round, so a batch delivered mid-round still matches the badges on screen.
