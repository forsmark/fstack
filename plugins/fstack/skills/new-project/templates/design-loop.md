## Design loop

This project uses the design loop. Load the skill `fstack:design-loop` before you draw, change or review a wireframe, and when the owner says they commented on a design.

- The OpenPencil server's MCP address is `{{OPENPENCIL_MCP}}`. It is added to Claude Code as the MCP server `openpencil`.
- The project's document on that server has the id `{{OPENPENCIL_DOCUMENT}}`. Draw only in that document.
- A change that adds a page, or moves, adds or removes a part of one, carries wireframes. A change to copy or behavior alone carries none.
- The owner accepts the wireframes before the proposal gate.
- The accepted wireframes are in the change's folder, `openspec/changes/<change>/wireframes/`, and the commit of the proposal gate holds them.
