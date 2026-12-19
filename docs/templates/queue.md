# queue template

One board per campaign: a thin list of the decisions waiting for the user, nothing else. A card is one question, the options with what each one causes, the recommended one marked, and a link to the board that orients the reader — written by the agent that did the work, not relayed by the one filing the card. Open asks render first, then the campaign's parked backlog folded away, then a table of what the user has reviewed vs. what changed since, then the campaign's open PRs in merge order.

**The card is not the place for the context.** When the ask comes from another agent, that agent publishes its own board (a `review` board with the design, the evidence, the diff) and the card carries it as `read_first`. A `context_link` to a ticket or a PR can ride along; it does not orient anyone. A card whose `body` runs past a few sentences is a relay that should have been a board.

```
easel open --template queue --data queue-<campaign>.json --title "Decision queue — <campaign>"
```

The board is orchestrator-owned: one writer edits the data file and republishes; executors never touch it. Run each drafted entry through `queue-lint` (installed next to the `easel` CLI) before filing — a context-free cheap model flags shorthand the reader could not decode. `queue-lint` shells out to the `claude` CLI, so it needs Claude Code installed; without it it exits 2 immediately naming what is missing, rather than failing per entry.

## Input schema

```jsonc
{
  "campaign": "string",              // required
  "entries": [{
    "id": "string",                  // required, unique among open entries — becomes the widget id
    "pane": "string",                // required — which agent pane asked
    "kind": "decision|review|merge", // required
    "question": "string",            // required, plain English — the one-line ask; the sentence the reader answers; inline markdown (links, code)
    "title": "string",               // optional — a label above the badges, 80 chars max, no "?"; the question is not repeated here
    "read_first": {                  // optional — the board that orients the reader, by the agent that did the work
      "url": "string", "title": "string", "by": "string"
    },
    "body": "string",                // optional, markdown — a few sentences at most; past 400 chars it must ride with read_first
    "options": [                     // optional; default ["approve", "reject", "discuss"]
      { "value": "string", "label": "string",   // label: the words on the button, five max
        "basis": "string",                      // one line: what picking it causes
        "recommended": true }                   // at most one
    ],
    "context_link": "string",        // optional — ticket/PR URL; rides beside read_first, never replaces it
    "filed_at": "ISO-8601 string",   // required
    "status": "open|answered"        // required
  }],
  "backlog": [{                      // optional — parked ideas, folded under the open asks
    "id": "string",                  // required, unique within the backlog — the widget id is "backlog-<id>"
    "title": "string",               // required — what the idea is
    "source": "string"               // required, free text — where it came from: "agent idea, 18 Oct", "you said backlog"
  }],
  "review_stamps": [{                // optional
    "artifact": "string",
    "last_reviewed_version": "string",
    "current_version": "string"      // != last_reviewed_version renders "changed since review"
  }],
  "boards": [{                       // optional — the campaign's other active easel boards
    "title": "string",
    "url": "string",
    "note": "string"                 // optional — what the board holds
  }],
  "cards": [{                        // optional — every card in the campaign; renders last as "Campaign status"
    "title": "string",               // required
    "status": "string",              // required — its own column, as a badge (ready/merged green, hold amber)
    "note": "string",                // optional — what the card does
    "url": "string"                  // optional — links the title (the PR once one exists)
  }],
  "cards_summary": "string",         // optional — one line above the cards table (counts)
  "open_prs": [{                     // optional; array order is merge order
    "number": 123,
    "url": "string",
    "title": "string",
    "pane": "string",                // optional — the agent pane that owns the PR; renders as its own column, "—" when absent
    "blocked_by": 122                // optional — renders "waits on #122"
  }]
}
```

**An open `decision` or `review` entry must carry a `body` or a `context_link` — rendering throws otherwise.** A vote stripped of its brief leaves the reader choosing from a single sentence and three buttons, and that has produced a rejected sign-off; `merge` entries are exempt because the PR link is the context: put it in the `question` as a markdown link, or in `context_link`.

Three more shapes throw on an open entry, because a printed warning was not enough to stop them: a `title` over 80 characters or containing a `?` (it was restating the question that renders in bold right under it), a `body` over 400 characters with no `read_first` (a relay of another agent's work that should have been that agent's board), and an option `label` over five words (the consequence belongs in `basis`, which renders above the buttons; a sentence on the button also becomes the sentence-long value routed back to the pane).

## Rendering rules

- Open entries render before answered ones, each an accented card with a vote widget (`data-widget-id` = entry id). Answered entries render muted, badge only, no widget, inside a collapsed `sd-collapse` details block.
- `read_first` renders as "Read first: <title> by <agent>" above the question. `title` renders as the card title; `question` renders inline markdown (links, code, bold, italic) on one line, never block elements; `body` renders as markdown under the question, folding into an `sd-collapse` when longer than ~400 characters.
- Each option's `basis` renders as one bullet above the buttons, with the recommended one marked; the button shows only the `label`. **The consequence goes in `basis`, never in the label** — a label is also the value routed back to the pane, so a sentence-long label makes the recorded answer a paragraph. Options listed in the `question` or `body` as `(a) … (b) …` with the default approve/reject/discuss buttons underneath cannot be answered with a click; make them the options.
- An open entry shows a press from an earlier round only while the entry has not changed since that press. A sent press shows its button pressed with a "sent <time>" chip beside it; an unsent press shows its button pressed and stays counted in the Send tray. A change to any field the entry shows (`kind`, `pane`, `title`, `read_first`, `context_link`, `question`, `body`, `options`, `filed_at`), or a round published without the entry, clears the press from the entry, because an entry that changed or came back waits on the reader again. A press that was unsent at that point stays in the Send tray and is delivered at the next Send, carrying the round it was made on. A field rewritten to a value that renders the same counts as a change. The same holds for the backlog and open-PR buttons, where any change to the row clears the press.
- Each open entry carries `<time data-live-age datetime="...">` — the chrome recomputes "waiting 2h" from `filed_at` every 30s, so a long-open tab never shows a stale age.
- A `review_stamps` row whose versions differ gets a warning badge; matching versions get "current".
- Empty sections vanish; an empty `entries` list renders "Nothing waiting." — so a freshly seeded board (`{"campaign": "...", "entries": [], "review_stamps": [], "open_prs": []}`) publishes cleanly at wiring time.

`backlog` renders as a "Backlog (parked)" section right under the open asks, folded shut in an `sd-collapse` details block, one row per idea with its source and a **Build this** button (widget id `backlog-<id>`, single option `build`). An empty or missing `backlog` renders nothing. A click queues ordinary draft feedback; the listener receives `widgetId: "backlog-<id>", value: "build"`, dispatches the work, and drops the row (or files it as an entry) before republishing.

Each open-PR row renders two buttons on one widget (id `pr-<number>`) in the **Merge** column: **Merge for me** (value `merge`) and **I merged it** (value `merged`). A click queues it as ordinary draft feedback; the listener receives `widgetId: "pr-<number>"` with that value. On `merged` the reader has merged it already: update the data file (drop or restate the row) before republishing. On `merge` the reader asks the listener to merge it, and the click is the go (the skill's "a pick on a board is the user's go"): the listener merges it or puts it in the merge queue in that turn, restates the row as queued while it waits, and drops the row once it is merged. If the listener will not or cannot merge (its checks are not green, or the campaign it serves does not let it), it keeps the row and tells the reader why in one line.

## Answer flow

Votes ride the standard widget protocol: a click queues a draft, Send delivers it, and `easel await <key> --agent <id>` returns it with `widgetId` = the entry id. The listener routes the answer to the pane that asked, deletes the entry from the data file, and republishes: the queue lists what waits on the reader, and the pane that asked keeps the record of the answer.
