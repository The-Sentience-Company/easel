# easel — usage

A review board is a page an agent publishes, a human annotates in the browser, and the agent reads feedback back from. The daemon runs under launchd and owns all state, so nothing is tied to the session that published it.

## Install

```
npm install          # deps + postinstall builds the whiteboard bundle
install/install.sh
```

Idempotent — re-running converges to the same state. It writes `~/Library/LaunchAgents/com.sentience.easeld.plist` (derived from the clone's own location, never a hardcoded path), bootstraps the agent, puts an `easel` entry point on PATH, and waits for `/health`.

Nothing updates itself after this: upgrading is `easel update`, manual by design, and the opt-in alternative is `easel autoupdate on` — [Auto-update](#auto-update) explains what it does and why it is not the default.

`install.sh --uninstall` boots the agent out, removes the plist, and removes the entry point.

**It deliberately leaves `~/.easel/` alone** — your boards, sources, whiteboards, and `easel.db` all survive an uninstall, so reinstalling later picks up exactly where you left off. Nothing prompts you about this, so if you meant to erase everything, that is a second, separate step:

```
rm -rf ~/.easel        # or $EASEL_DATA_DIR — every board you ever published
```

**The installer never touches an `easel` it did not create.** The entry point it writes carries a marker naming this checkout; on install an unrecognised `easel` is a hard error telling you to remove it or pass `--bin-dir`, and on uninstall it is left alone. Nothing else on your PATH is at risk.

### Configuration

| Variable | Effect |
|---|---|
| `EASEL_PORT` | Port the daemon listens on. Defaults to 4400. The installed entry point is generated with this port baked in, so the CLI and daemon cannot drift apart — an explicit `EASEL_URL` in your own environment still wins. |
| `EASEL_DATA_DIR` | Where `easel.db`, `daemon.log` and `comment-box.log` live. Defaults to `~/.easel/`. `comment-box.log` records what reached an open comment box (focus, pastes, input; lengths only, never the text), so a dictation that did not land can be traced: `tail -n 50 ~/.easel/comment-box.log`. |
| `EASEL_NODE` | Interpreter the agent runs under. Set it at install time and it is written into the plist, because a launchd agent does not inherit your shell. Otherwise the launcher resolves node at every launch. |

All three are read at install time; re-run `install.sh` to change one.

**The note box's buttons.** The box that opens on a selection has three buttons: "Explain this", "Show the evidence" and "Draw this". A click queues a note whose text is the button's own, so the agent listening on the board reads the ask itself. To set your own, list them under `noteButtons` in `config.json` in the data directory (`~/.easel/config.json`):

```json
{
  "noteButtons": [
    { "label": "Explain this", "text": "/explain" },
    { "label": "Show the evidence" },
    { "label": "Draw this" }
  ]
}
```

The list replaces the built-in three, in its order. `label` is what the button says and `text` is the note it sends. A built-in label given no `text` keeps easel's text for it (the `POPOVER_ASKS` list in `chrome/client.js`; a button's tooltip shows its text). An entry with no label, or with no text under a label that is not built in, is left out, and an empty list shows no buttons. A board reads the file when its page loads, so a change shows after a reload of the page; nothing is restarted.

### Editing easel itself — what needs a restart

**`chrome/easel.css` is live on save.** It is read from disk per request, so a style change shows up on the next page load.

**Everything else needs a restart.** `daemon/`, `templates/` and `render/` are JavaScript: the daemon holds a `templateCache` and Node caches ES modules besides, so a running daemon keeps serving the code it started with no matter what is on disk.

```
launchctl kickstart -k gui/$UID/com.sentience.easeld
```

`install.sh` does this for you, so a normal install or upgrade is fine. It only bites when editing in place.

Adding a new template type has its own guide: [templates/creating-a-template.md](templates/creating-a-template.md).

### Upgrading the installed daemon

```
easel update
```

Pulls the installed checkout (`--ff-only`), reinstalls deps, rebuilds the excalidraw bundle, then re-runs `install.sh` — so plist/launcher/shim changes shipped by the pull actually converge — preserving the installed port, state dir, and node pin, and waits for `/health` on the installed port. It always targets the checkout the CLI shim was installed from — never your dev worktree — so the daemon's home can be a dedicated clone (e.g. `~/.easel/app`) that no development ever touches. To move the daemon's home, clone anywhere and re-run `install.sh` from the new clone; the shim and plist converge to it.

**A verification done without that restart is invalid, and it fails in a way that looks like success:** the old template renders without erroring, so the board just quietly shows the pre-change behaviour. Publishing through `--template` after a kickstart is the check that actually exercises the daemon's template path — publishing pre-rendered HTML does not, because that path never loads a template at all.

### Auto-update

Off by default, and that is a position, not an omission. easel ships enhancements regularly and `easel update` is the whole upgrade — but an auto-updater is standing permission to execute whatever the remote ships next: `git pull` brings new code, `npm install` runs dependency lifecycle scripts, and the daemon restarts into all of it, unattended. A tool your agents drive deserves to have that decision made consciously, so nothing here installs itself until you say so.

Worth saying before describing the shipped one: **writing your own auto-updater is a good first exercise in AI-security hygiene.** The questions it forces — which remote do I trust, what checks does new code pass before it runs on my machine, what may run at install time, where is the record of what changed — are exactly the questions worth asking of every agent-adjacent tool you allow to modify itself. A short shell script and a launchd plist will do it, and `install/auto-update.sh` is a readable reference.

The shipped one:

```
easel autoupdate on            # daily, 10:00 by default; --at HH:MM picks the time
easel autoupdate off           # removes the agent and records the choice, so agents stop suggesting it
easel autoupdate status        # on / off / unset
```

What each run does, and refuses to do:

- **Fast-forward only, default branch only, clean tree only.** A dirty checkout, a feature branch, or a diverged history (a force-push, say) is a situation for a human; each is skipped and logged, never resolved unattended. The branch must also track `origin/<default>` itself — a default-named branch tracking a fork is refused, so an unattended update cannot install from outside the remote you think it is following.
- **Nothing new, nothing touched.** When the checkout is current and the daemon is running it, the run exits without reinstalling or restarting anything, so an enabled updater does not drop your live board tabs once a day for no reason.
- **One update path.** An actual update delegates to the same `install/update.sh` → `install.sh` converge that a manual `easel update` uses, so auto and manual cannot drift apart.
- **Restarts a daemon left behind.** When the checkout is current but the installed daemon booted from older code, which is what a `git pull` by hand leaves, or does not answer, the run does a full `easel update` to restart it. If the daemon is still behind afterwards, the log says so.
- **A written record.** Every run appends to `~/.easel/auto-update.log`: timestamp, verdict, the incoming commit subjects logged before they land, and the range that actually landed logged after — so an origin that moves mid-update cannot leave unlogged code running. "What changed on this machine, and when" always has an answer.

What it does **not** do: verify anything beyond your clone's `origin` remote over its existing transport. If your trust model wants review-before-run, signature checks, or a canary period, that is precisely the write-your-own exercise above.

## Telemetry

Once a day, and on the first start after an update changes its version, easel sends one anonymous heartbeat to `https://api.sentience.com/telemetry/easel-heartbeat`:

```json
{ "installId": "3f2b8c1e-…", "version": "0.2.0", "os": "darwin" }
```

- `installId` is a random UUID generated on first start and kept in `~/.easel/install-id`. It is not derived from anything about you or your machine.
- Nothing else is sent: no board contents, no file names, no usernames, no hostnames. The collector keeps no IP address beyond ordinary server request logs.
- Why: easel has no accounts and no server, so this is the only way to know how many installs are in use. The collector forwards each heartbeat to PostHog and counts distinct install ids.
- At most one heartbeat a day per version, sent after the daemon is already serving. A failure is ignored and never retried until the next start.

Turning it off:

```
easel telemetry off        # writes ~/.easel/telemetry.off; the daemon checks it on every start
easel telemetry on         # removes it
easel telemetry status     # on / off
```

`EASEL_TELEMETRY=off` works too. Set at install time (`EASEL_TELEMETRY=off install/install.sh`) it writes the same marker, because the launchd agent never sees your shell's environment; set on a daemon you run by hand, it applies to that process.

## The loop

1. `easel open --template review --data plan.json --title "..."` — publishes and returns a URL. Re-opening an existing board returns the same session.
2. The human annotates any element or text selection, and clicks widgets. Annotate mode is on when the page loads, and only its own toolbar button turns it off — Escape never does, so dismissing a panel cannot silently cost you the mode. Comments **and widget clicks** queue as drafts and are only delivered by **Send**, which appears in the topbar whenever drafts exist. Reselecting a widget option replaces the queued value — one draft per widget, never a duplicate. Each annotation gets a 2-char badge (`A1`, `A2`, …) shown both in the page gutter and on its feedback row, so the two are matchable at a glance; hovering either highlights the other, clicking a row scrolls to its element, and hovering a badge shows its comment. To drop a draft, click its badged element again, or use the panel's Remove. `f` toggles the feedback panel and `c` the conversation. Escape dismisses whatever is on top — an open annotation popover, then an open whiteboard, then an open panel — and nothing else. Diagrams open a whiteboard, which opens zoomed to fit the whole diagram rather than clipping a wide one at 100%; the **Fit to diagram** button restores that view after you pan or zoom.
3. `easel await <key>` — one foreground call that blocks until feedback actually arrives. No clock ever wakes it: it silently re-attaches across long-poll windows, dropped connections, and daemon restarts, and exits only on feedback, cancel, or board end. Safe to re-run: the cursor is server-side per agent, so a repeat call re-delivers the same unacked batch rather than losing it, and a new await from the same agent supersedes an abandoned one (exit 0). Publishing a round drops your own parked listener in-turn (`dropped: true`, exit 0) — relaunch the await after each publish.
4. Apply the feedback, then `easel publish <key> --note "round 2: ..."` to close a round.

Full command reference and HTTP shapes: `docs/api.md`.

## Choosing a template

| Template | Use it for | Doc |
|---|---|---|
| `review` | plans, designs, comparisons — prose sections plus decisions and votes | [templates/review.md](templates/review.md) |
| `eval` | eval runs — three modes on data shape: dossiers, blind compare, item matrix | [templates/eval.md](templates/eval.md) |
| `compare` | 2–6 named arms side by side — before/after, variants, shipped vs certified — one verdict per case | [templates/compare.md](templates/compare.md) |
| `replay` | conversation exchanges replayed through 2–4 named arms — same message, one reply per arm, one verdict per exchange | [templates/replay.md](templates/replay.md) |
| `gallery` | image candidates judged by looking — design concepts, generated imagery, UI states | [templates/gallery.md](templates/gallery.md) |
| `rulings` | labeled cases adjudicated one by one — answer keys, goldens, triage lists, model-vs-key disagreements | [templates/rulings.md](templates/rulings.md) |
| `queue` | a campaign's open decisions on one board, orchestrator-owned | [templates/queue.md](templates/queue.md) |
| `page` | anything else — hand-authored HTML through the same shell | [templates/page.md](templates/page.md) |

Templates are pre-audited, so a generated board cannot hit the layout and contrast problems that hand-written HTML kept reproducing. Reach for `page` only when the shape genuinely is not a review or an eval.

## Authoring rules

These are the whole list. Everything else the old workflow required is now handled by the daemon or the design system.

- **Emit JSON, not HTML.** For `review` and `eval` you supply data; the template owns the markup.
- **Never use the `sf-` class prefix and never set `data-sid`.** Both belong to the chrome and the daemon. The `page` template rejects input that does.
- **Compose `page` HTML natively in the `sd-` vocabulary** — read [templates/page.md](templates/page.md) first and pick structure from content shape: an `sd-metrics` row for the load-bearing facts, an `sd-grid` of `sd-card`s per mechanism part, `sd-callout-success`/`-error` side by side for worked examples, badged status tables for edge cases. The classes carry the layout and contrast guarantees; content drafted as markdown and wrapped in a card arrives flat.
- **Collapses are `<details>`/`<summary>`.** A `tabindex` div is captured by the annotation layer and never opens.
- **Mermaid goes in a ` ```mermaid ` fence** (or a `<pre class="mermaid">` for `page`). It is rendered to inline SVG at publish time — write a normal `<br/>` in a node label, no entity escaping needed.
- **Widgets are declarative**: `data-widget="vote|decision|approve|rating"`, a unique `data-widget-id`, and options carrying `data-option="<value>"`. The daemon binds the behavior.

## What the daemon handles for you

Round tagging (the server diffs rounds and renders the pills), change tracking between rounds, the layout audit (advisory — it never blocks the reveal), and the design system, which ships with the daemon rather than being chosen per board. None of it needs a helper process or a snippet pasted into the page.

## Opening boards from your phone

The daemon only listens on `127.0.0.1`, so another device can't reach it directly. With [Tailscale](https://tailscale.com) on the Mac and the phone (same tailnet), one command publishes it to your own devices:

```
tailscale serve --bg 4400
```

Boards are then at `https://<your-mac>.<tailnet>.ts.net/b/<key>`: the `127.0.0.1:4400` link with the start swapped. `tailscale serve status` prints the exact address, and `tailscale serve --https=443 off` stops it.

- **Links follow you.** On a board opened through that address, tapping a link to the daemon (`http://127.0.0.1:4400/…` or `localhost:4400`) goes through the same address, so moving between boards keeps working. On the Mac itself nothing changes. Links to other local ports are left alone, because those servers are only reachable if you serve them too.
- **Only on a tailnet that is yours.** The daemon has no login, so every device on the tailnet can read and change boards. Never use `tailscale funnel`, which would put it on the public internet.
- **Whiteboards don't open this way yet.** Their frame only accepts `127.0.0.1` as its parent page.
