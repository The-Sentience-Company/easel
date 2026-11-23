# review template

A board that is mostly decisions you need answered, with the plan or design behind them as prose.

```
easel open --template review --data plan.json --title "Retry budget"
```

## Input schema

```jsonc
{
  "title": "string",                 // required
  "about": "string",                 // optional, markdown: what the work is, before any ask — what it does for a person, what was wrong, what this round changes (depth rules in authoring.md)
  "summary": "string",               // optional, markdown: the ask and the status

  "metrics": [                       // optional — stat tiles above the first section
    { "label": "string", "value": "string|number", "note": "string" }
  ],

  "sections": [                      // optional
    {
      "heading": "string",           // required
      "tab": "string",               // optional — groups sections into tabs; rules in tabs.md
      "body": "string",              // optional, markdown
      "badges": [                    // optional
        "plain label",
        { "label": "string", "tone": "success|warning|error|info" }
      ],
      "blocks": [                    // optional — layout under the prose; see the block rule below
        { "kind": "cards",    "items": [ { "title": "string", "body": "markdown", "badges": [ ...as above ] } ] },
        { "kind": "callouts", "items": [ { "tone": "info|success|warning|error", "title": "string", "body": "markdown" } ] },
        { "kind": "island",   "title": "string", "height": 360, "html": "string" }
      ],
      "decisions": [ ... ],          // optional, same shape as top-level; renders inside the section
      "votes": [ ... ]               // optional, same shape as top-level; renders inside the section
    }
  ],

  "decisions": [                     // optional — board-wide only; see placement rule below
    {
      "id": "string",                // required, unique across the board
      "what": "string",              // optional, accepted but not shown (it was the "What this is" line)
      "why_you": "string",           // optional, accepted but not shown (it was the "Why you decide" line)
      "question": "string",          // required
      "context": "string",           // optional, one-line help
      "options": [                   // required, non-empty; every option is an object with a basis
        { "value": "string",
          "label": "string",         // two or three words — the words on the button
          "basis": "string",         // required: one line on what picking it changes for a user or the reader; renders as a bullet above the buttons
          "recommended": true }      // at most one; renders a mark on that bullet
      ],
      "detail": "string"             // optional, markdown shown above the widget — evidence, not the per-option argument
    }
  ],

  "votes": [                         // optional
    {
      "id": "string",                // required, unique across the board
      "question": "string",          // required
      "type": "vote|approve",        // optional, default "vote"
      "options": ["yes", "no"],      // optional, default ["yes","no"]
      "context": "string"            // optional
    }
  ]
}
```

At least one of `sections`, `decisions`, or `votes` must be present. `id` values must be unique across decisions *and* votes on the board — inline and top-level alike — a collision throws, because two widgets sharing an id would record to the same key.

**Placement rule: put each decision inside the section that motivates it** (`sections[].decisions`), so the reader answers with the relevant context directly above — never make them scroll back up from a pile at the bottom. Top-level `decisions`/`votes` render in a trailing "Decisions"/"Votes" section; reserve those for calls that genuinely span the whole board (final approve, overall verdict). A board whose every decision sits at the bottom is almost always mis-authored. Inside the section means beside the widget: the evidence a call rests on goes in that decision's `detail` (a table works there too), not in a body table the widget sits below. A call whose answer can differ per row, file, or case is one decision per item, each `detail` carrying that item's evidence and diff; a set judged entirely case by case can instead be a `rulings` board, which gives every case its own vote.

**Block rule: parallel or boxed content leaves the prose and takes a block.** Blocks render after the section's body, before its decisions. Which block:

- two or three parallel things of a few lines each (goal beside non-goals, options) → `cards`, side by side; six paragraph-length parts squeeze into unreadable columns and stay prose with bold leads. The template stacks a cards or callouts block into one column when it has more than three boxes or any box carries a table, a fence or more than about 90 words, and the publish output names it, because side-by-side columns clip a table and wrap a paragraph word by word; two boxes always sit side by side
- the thing that changed against its background, or the answer to an annotation → `callouts`; two or more sit side by side, one stands alone
- a mockup, image comparison, or custom composition → `island` (hand-authored HTML in a sandboxed frame; `height` is the frame's pre-load height in px; before writing it, read page.md § "Artifact guidance on easel" and § "Islands")
- numbers → `metrics` or a table in the body
- a status → the first line of `summary`, with the ask, replaced each round, never stacked; what the work is stays in `about`

A section over 250 words with no list, table, or block trips the publish check.

**Metrics frame the sections below them** — the 3–5 numbers that decide how the reader reads everything else (what it costs, how many, how often, what breaks). They render as a tile row above the first section. A board of only metrics throws: there is nothing to frame.

**Sections do not carry an authored fold.** The chrome gives *every* headed section a reader-controlled collapse toggle that starts open, so depth is the reader's call, not the author's — a board that opens with its content already hidden reads as a board with nothing in it.

## Markdown supported in prose fields

Markdown is the only structure a prose field has, so `authoring.md`'s paragraph rule applies to `summary`, `body`, and `detail` alike: terms, options, labeled facts, and steps are a table or list, not a paragraph.

Headings, ordered and unordered lists, blockquotes, fenced code, ` ```mermaid ` fences, tables, inline `` `code` ``, `**bold**`, `*italic*`, `[links](https://example.com)`, and images. `![alt](src)` takes an `http(s):` URL or a path to an image file (absolute, `~/`, or relative to the data file; a name with spaces in `<…>`), which easel copies into the board at publish. An image with alt text and no size hint is a figure: the alt shown above it as its label, up to the column's width with no height cap. `![alt|96](src)` pins a width in px and stays a plain image, capped at 340px tall. Links take only `http(s):` and `mailto:`; anything else is dropped.

### Tables

GitHub-flavoured. Leading and trailing pipes are optional, alignment colons work (`:---`, `:---:`, `---:`), inline formatting works inside cells, and `\|` is a literal pipe. Every table ships inside `sd-tablewrap`, so a wide one scrolls in its own container rather than making the page scroll sideways.

Row width is the header's: **a short row is padded with empty cells, and a long row's surplus cells are dropped.** That matches GitHub — but it means an extra cell disappears silently, so keep rows the width of the header.

Alignment is carried on a class, not a `style` attribute. The publish sanitizer strips `style`, so any hand-authored HTML that aligns via inline style will lose it — use the same `sd-align-left` / `sd-align-center` / `sd-align-right` classes.

## Behavior

`about` renders as plain opening prose between the summary and the first section, with no box and no label, so the reader meets the work before the ask; a mermaid fence inside it renders like one in a body. It is optional; when present, the reader checks report one that opens on the ask or a status. A board asking four or more questions is a decision queue, and the template refuses an `about` on it.

Each decision renders as its question, then one card per option: the option's label, the recommended one marked, and its `basis` line under it, so the consequence of each choice is on the thing you click. `detail` renders above, for the evidence the options rest on. A decision missing an option's `basis` throws with the path; a board opened before decisions carried basis lines keeps publishing without them. `what` and `why_you` are still accepted, so data written for the old "What this is" / "Why you decide" lines publishes unchanged, but they are no longer shown or required. Votes carry no basis. A widget the reader answered on an earlier round opens with that choice shown pressed and the buttons live — a new click records a new answer.

Decisions and votes render as widgets. A click queues the choice as a draft on the same queue as annotations — reselecting replaces it — and **Send** delivers everything together; nothing reaches the agent before that.

Diagrams in a `mermaid` fence are rendered to inline SVG when the board is published. Write `<br/>` normally in a node label. Unstyled diagrams render every node one uniform colour — when the nodes differ in kind (pipeline vs external system, happy vs failure path), paint them with the palette in `mermaid.md`'s authoring section.

## Errors

`render` throws a `TemplateError` naming the exact path — for example `review.sections[2].heading must be a non-empty string`. Fix the data; the template never silently renders a partial board.
