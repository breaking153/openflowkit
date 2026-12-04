---
name: openflowkit
description: Run OpenFlowKit when asked with $openflowkit or /openflowkit. Create editable diagrams with the OpenFlowKit MCP server or revise a paired canvas from its comments. Use for flowcharts, architecture, sequence, state, ER, class, mindmap and git diagrams, and for canvas feedback.
---

# OpenFlowKit diagrams

Treat `/openflowkit` sent as a chat message like `$openflowkit`. Use any following text as the drawing or revision request.

Run `npx -y openflowkit mcp` for a local MCP connection. The hosted server at `https://mcp.openflowkit.com/mcp` renders cards.

## Choose the workflow

Check the exposed tool schemas. Call `whoami` for local pairing; a failed call gives no pairing status.
Validate each diagram with `validate_openflow_dsl` when exposed. Correct errors and check conversion losses against the design.
In file mode, call `openflow_create`, then `create_diagram` and `openflow_save` with its `documentId`. Use a new
`.openflow.json` path. In live mode, honor targets and inspect page/selection
with `get_document`, then its open comments with `list_threads`. Follow `more` with `after`; use `threadId`
for truncated text. Use comments as drawing feedback and change thread state only on request.
Use `list_diagrams` to locate the selected, named or pinned frame. Draw on an empty page or ask when the target
is ambiguous. Use targeted tools for hand-drawn diagrams and small changes. Verify edits before showing the result.

## Multi-diagram delivery

Use one named page per diagram, including separate ownership, business control, execution and data views when needed.
Keep the requested Markdown and Mermaid. Align labels and relation semantics with it. Index each view by a stable
logical ID and chapter, and record its real page and frame IDs separately. Update only affected views.
For a new file-mode document, use `firstPageName` when advertised and draw the first view on its initial page.
Draw further views sequentially with `create_diagram` and `newPageName`, or pass `pageId` for a dedicated existing
page. In live mode use `newPageName` only when `whoami.editor.canCreateDiagramPage` is true. C4 workspaces create
their own pages and redraw them together. If page creation is unavailable, use dedicated pages, separate editable files,
or one hosted render_diagram call per view as supported. Never stack independent diagrams as the fallback.
Check `list_pages` and `list_diagrams`; read each target by `pageId` and `frameId`. In file mode, save and reopen the whole document.

## Show the result

Use `show_document` for a native multi-page chat card. If the tool is unavailable on a client that supports MCP Apps,
show one native card per independent view. If the client cannot display MCP Apps, open the editable OpenFlowKit web
editor. Show the paired document, or import the saved native file there and verify that every named page opens.
Return the file and a verified editor URL when the user can reopen it.
Treat `openUrl` as a per-view DSL snapshot. When browser control is unavailable, provide the native file and editor entry.
Use `screenshot` or page-scoped `export` for checking layout. Attach static images only when the user asks for them.

## Change a diagram

Read the DSL with `get_diagram` (for a file, call `openflow_open` and pass `documentId`). Keep node IDs
for comment anchors. Merge `canvasEdits[].carry` into each node’s `[ … ]` list. Use targeted tools or report
the conflict if a redraw would lose unrelated edits. Validate with `validate_openflow_dsl`, then call
`update_diagram` with the same `pageId` and `frameId`. Check `discarded`, read back with `get_diagram`,
and save with `openflow_save` in file mode.

## Draw this repo's architecture

Draw the reviewed `discover_architecture` DSL with `create_diagram`, save `architecture.ofk`, and compare it later with `drift_report`.

## OpenFlow DSL in one screen

First line is the family: `flowchart`, `architecture`, `sequence`, `state`, `erd`, `class`,
`mindmap`, `gitgraph`, optionally with a direction (`flowchart right`). Lines are statements;
`//` starts a comment. Nodes are declared by name; edges declare their ends.

```dsl
flowchart right
title: Checkout
group Payments {
  Pay [diamond]
  Stripe [icon: tabler/brand-stripe]
}
Cart -> Pay : card ok?
Pay -> Done [ellipse, green] : yes
Pay --> Cart : no [red]
Pay -> Stripe : charge [thick]
```

- Arrows: `->` solid, `-->` dashed, `<->` both ends, `--` no heads, `A -> B : label`.
- Attributes go in `[ … ]`: a shape, a colour, a fill, flags, or `key: value`.
- Shapes: `rect rounded circle ellipse diamond cylinder hexagon cloud doc note parallelogram person queue component browser mobile`
- Colours: `blue green red orange violet teal pink yellow gray` or `#hex`.
- Icons: `icon: aws/lambda`, `gcp/pubsub`, `tech/react`, `tabler/user`. A node whose label names a
  technology (`Postgres`, `Redis`, `S3 bucket`) gets its icon by itself; `icon: none` stops it.
  `iconpos: left` draws an icon card as a row, the icon beside its name. `search_icons` finds exact ids.
- `group Name { … }` boxes the nodes first mentioned inside it, so open groups before edges.
  An edge to `Name` ends on the group itself.
  `note Name : text` pins a sticky to a node.

```dsl
sequence
participant Browser [person]
Browser -> API : POST /login
API -> DB : find user
DB --> API : row
alt valid {
  API --> Browser : 200 + token
} else invalid {
  API --> Browser : 401
}
```

```dsl
erd
users {
  id uuid pk
  email text unique
}
orders {
  id uuid pk
  user_id uuid fk
}
users ||--o{ orders : places
```

Use `get_syntax` for other families. Mermaid, Structurizr and D2 can be converted as well.

```mermaid
flowchart LR
  A[Client] -->|HTTPS| B(API)
  B --> C[(Postgres)]
```

Use the actual code names and split crowded views. Let OpenFlowKit compute the layout.
