# design-loop

How a session and the owner agree on a page's look before it is built. The
session draws a wireframe in [OpenPencil](https://openpencil.dev/) through
MCP, in the owner's open browser. The owner pins comments on the design. The
session reads each comment, applies it and answers in its thread.

Claude loads the skill in a project whose `AGENTS.md` names the design loop.
You can also start it as `/fstack:design-loop`.

A project opts in. [new-project](../new-project/README.md) asks about it, and
[update-project](../update-project/README.md) audits it only in a repo that
opted in. The section "Design loop" of the project's `AGENTS.md` names the
OpenPencil server and the project's document on it, and says which changes
carry wireframes. One server holds the documents of all your projects.

The skill covers:

- how a session signs in to the server, also from another device,
- how it draws from the code's own tokens, fonts and assets,
- how it checks its own drawing,
- how it reads, applies, answers and resolves comments,
- how the accepted wireframes go into an OpenSpec proposal, so the proposal
  gate of the `spec-checks:practice` skill covers them.

## What it needs

- An OpenPencil Cloud server that the owner's browser and the session both
  reach, with `agent_pairing` and `[oauth]` on. The server's docs are at
  <https://openpencil.dev/cloud/self-hosting/>.
- The server added to Claude Code as the MCP server `openpencil`:

  ```
  claude mcp add --transport http openpencil <address>
  ```

  The address is the server's MCP address, which ends in `/mcp`.

- A browser with the document open while the session draws.

## Files

- `SKILL.md`: the steps.
