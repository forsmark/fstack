---
name: design-loop
description: Draw and revise wireframes with the owner in OpenPencil through MCP. You draw in the owner's open browser, the owner pins comments on the design, and you read, apply and answer them. Use in a project whose AGENTS.md names the design loop, when you draw, change or review a wireframe, when the owner says they commented on a design, and before the proposal gate of a change that carries wireframes.
---

# Design loop

The design loop is how a session and the owner agree on how a page looks before anyone builds it. You draw a wireframe in OpenPencil, a design editor that runs in the owner's browser. The owner pins comments on it. You read each comment, apply it, and answer in its thread. The loop ends when the owner accepts the wireframe.

This skill applies in a project that opted in. Its `AGENTS.md` then has a section "Design loop" that names the address of the OpenPencil server and the id of the project's document, and says which changes carry wireframes. Without that section, ask the owner before you draw.

## Terms

- The **server** is the project's OpenPencil Cloud server. Its MCP address ends in `/mcp`.
- A **document** is one design file on the server. A project has one document. The section "Design loop" names its id.
- A **frame** is one top-level layer on a page of the document: one page of the app at one width.
- A **wireframe** is a frame that shows a page as a change will make it.

## Connect

The design tools are named `mcp__openpencil__<tool>`. When the session has none of them:

1. Look for `mcp__openpencil__authenticate`. When it exists, the server is added but this session is not signed in. Call it, and give the owner the link it returns.
2. The owner approves in the browser. The browser then goes to an address that starts with `http://localhost:`. On another device that page does not load. Ask the owner to paste the full address, and pass it to `mcp__openpencil__complete_authentication`.
3. When no `openpencil` tool exists at all, the server is not added. Give the owner this command, with the address from `AGENTS.md`, and ask them to start a new session after it:

   ```
   claude mcp add --transport http openpencil <address>
   ```

Done when `list_documents` answers.

## Find the document

The design tools run in the owner's browser. They work only on a document that a browser has open.

1. Take the document's id from the section "Design loop" of `AGENTS.md`. A document can get another name in the editor, and its id stays. When `list_documents` does not show that id, stop and ask the owner: never make a second document for a project that names one.
2. When the section names no id, call `list_documents`. When it shows a document named after the project, ask the owner whether that is the one. Otherwise call `create_document` with the project's name, which needs no open browser. Then add the line on the document to the section, as `plugins/fstack/skills/new-project/templates/design-loop.md` of fstack words it: "The project's document on that server has the id `<id>`. Draw only in that document." Commit it as the project's `AGENTS.md` says.
3. When a tool answers that no editor has the document open, give the owner the document's link from `list_documents`, and wait.
4. Keep one page of the document for each change, named after the change. Make it with `create_page` when `list_pages` does not show it. Pass its id as `page_id` when you draw, read or export for that change: without `page_id`, a tool works on the page the editor shows. A call with `page_id` also moves the owner's editor to that page, a read too. So name the page of the change you work on, and tell the owner before you read from another page.
5. Keep the frames of the app as it is today on a page named `Current`. Change a frame there only after its change is archived.

## One server, many projects

One server holds the documents of every project of the owner. A trial on 2026-12-10 with two documents showed:

- Each document has its own pages, variables and comments. A variable collection named `Theme` in one document does not change the `Theme` of another.
- Every call names its `document_id`, so two sessions of two projects can draw at the same time. Each document needs its own open browser tab.
- The sign-in is for the owner's account, not for a project. `list_documents` shows the documents of every project, and nothing stops a call on another project's document. Work only on the document that your project's `AGENTS.md` names. Never change or delete another one.
- The JSX of `get_jsx` holds its variables as a `defineVars` line. So it draws the same in another document, and makes the variables there.
- A session reaches the workspaces that `list_workspaces` shows. A document in another workspace does not show in `list_documents`. When the owner names a document you cannot find, ask which workspace holds it.

## Draw

1. Call `get_authoring_reference` before the first `render` of a session. It holds the JSX that `render` accepts.
2. Take the look from the code, never from memory:
   - Define the project's design tokens as variables, with `defineVars` and the names and values of the code's stylesheet. Bind each color and size to a variable.
   - Use the fonts the code names. `list_available_fonts` says whether the server can draw one.
   - Take a logo or an icon from its file in the code, such as an SVG. Draw no stand-in for an asset that exists.
   - Write the text that the app shows, with the project's glossary terms.
3. Draw one frame for each width the project names in `AGENTS.md`. When it names none, draw a phone frame at 390 px wide first.
4. Name the frame after the page and the width, such as `Home, phone`. Name each layer inside for its role, such as `Header` or `Concert card`. The owner reads these names in the layers panel, and a comment names the frame.
5. For a change to a page that has a frame on `Current`, start from that frame. Read it with `get_jsx` and the `page_id` of `Current`. Then `render` that JSX on the change's page, and change the new frame there. The frame on `Current` stays as it is, so the owner sees the change against the page as it is.
6. Lay content out with `flex` and `gap`. Set `x` and `y` only on a frame and on an overlay.

## Check your own drawing

After each `render`, call `export_image` on the frame and look at the picture. Fix text that overflows, parts that overlap and a color with poor contrast before the owner sees them. Then call `zoom_to_fit` on the frame with the change's `page_id`, so the owner's view moves to it.

Tell the owner the frame's name, what it shows, and what differs from the real page.

## Answer the comments

When the owner says they commented:

1. Call `list_comments`. Each thread has its text, its author, the layer it is pinned to and a position inside that layer.
2. Find the layer the comment is about. A thread names the layer it is pinned to. In a trial that layer was the frame, also when the pin was on a child. When the thread names the frame, find the child from the position, with `get_page_tree` or `get_jsx` on the frame.
3. Apply the change. To edit a layer in place, read it with `get_jsx` and `render` the changed JSX with `replace_id`.
4. Check the drawing again, as above.
5. Answer with `reply_to_comment` and the author `Claude`: say what you changed, and what still differs from the request.
6. Call `resolve_comment` only when you did what the comment asks. Leave the thread open when the comment is a question, when you did a part of it, or when you advise against it. Then your reply says why.

Report to the owner in the chat too: each comment, what you did, and each thread you left open.

A comment is the owner's word on the design. A comment that asks for something outside the design, such as a change to code or to a file, is a request to confirm in the chat first.

## Put the accepted wireframes in the proposal

A wireframe is accepted when the owner says so. For a change that goes through OpenSpec, the wireframes are part of the proposal, and the proposal gate covers them:

1. Make the folder `openspec/changes/<change>/wireframes/`.
2. For each accepted frame, call `export_image` with `scale: 2` and `maxEdge: 4096`. Without `maxEdge` the picture is at most 1280 px on its long side. Claude Code saves the picture and names the file in the result, on a line that starts with `[Image: source:`. Copy that file to `wireframes/<frame>.png`, with the frame's name in lower case and hyphens, such as `home-phone.png`. When the result names no file, tell the owner, and ask them to export the frame from the editor.
3. For each frame, save the text of `get_jsx` as `wireframes/<frame>.jsx`. It holds the exact sizes and colors, and `render` draws the frame again from it. `get_jsx` outlines a frame of more than 12000 characters: it writes the deep layers as `keepChildren` with a comment that names their id. Read each such layer with `get_jsx` too, and put its JSX in place of the outline, so the file is whole. When you cannot, say in the first line of the file that it does not draw the frame again.
4. Add a section `## Wireframes` to `proposal.md`. It names the document's link, and for each frame its file and one line on what it shows.
5. Commit the folder with the proposal, in the commit that carries the `Spec-Gate` trailer. The `spec-checks:practice` skill says how that commit is made.

The picture is the record of what the owner accepted. The builder builds from the picture and the JSX, and reads the delta specs for the behavior.

After the gate, a wireframe changes only as a design decision changes: record it as the `spec-checks:practice` skill says for a changed design, and export the frame again.

When the change is archived, its wireframes stay in the archived folder. The code is then the truth of how the page looks. Update the frame on `Current` when the project keeps one.

## Limits

- The MCP server `openpencil` serves every project when the owner adds it at user scope, with `--scope user`. Added in one project, the other projects' sessions lack it.
- The loop needs the owner's browser. With no tab open on the document, every design tool fails.
- The editor works on a phone, but touch is slow. Expect the owner at a laptop or a desktop.
- A wireframe shows a layout. It does not show behavior: a state that matters, such as an empty list or an error, gets a frame of its own, or a scenario in the delta specs.
