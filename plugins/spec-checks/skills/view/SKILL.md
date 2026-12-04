---
name: view
description: Shows the project's OpenSpec specs, open changes and Markdown files as web pages, on 127.0.0.1 or on the tailnet, with each scenario's steps and its test from the coverage map. Use when the user asks to see, read or browse the specs, a proposal or another Markdown document, when you point the user to a proposal or a document, or when the user controls the session from another device.
---

# View the specs, changes and documents

`spec-checks view` starts a read-only web server for the project. It has these pages:

- `/`: the index. It lists the open changes, the main specs and the other Markdown files.
- `/spec/<capability>`: one main spec, with each scenario's test from the coverage map.
- `/change/<change>`: one open OpenSpec change on one page: the proposal, the design, the tasks, each delta spec, then any other Markdown file of the change.
- `/doc/<path>`: one Markdown file, such as `/doc/docs/plan.md`. The list holds the files that git tracks or that `.gitignore` does not hide. It leaves out dot folders, such as `.claude/`, and links, since a link can point outside the project.

The project root is the nearest folder with `openspec/`, else the top of the git repo. The viewer needs no `openspec/checks.json`. Without that file, the spec pages show no coverage.

1. Choose where the user reads the pages. When the user controls this session through Remote Control, or reads on another device, add `--tailnet`. When the user sits at this machine, add `--open`.

   Done when you know the flags.

2. From the project root, run `spec-checks view` with those flags, with the Bash tool and `run_in_background: true`. The server runs until it is stopped, so a call in the foreground never returns.

   Done when the command runs in the background.

3. Read the output file. The first line is `view: http://127.0.0.1:<port>/`. With `--tailnet`, the second line is `view: https://<machine>.<tailnet>.ts.net:<port>/  (tailnet only)`. When the default port is in use, the viewer takes a free port, so read the port and do not assume it.

   Done when you have the URL.

4. Give the user the URL of the page they need. With `--tailnet`, give the tailnet URL. For a proposal, give `<url>change/<change>`. For a document, give `<url>doc/<path>`. For one spec, give `<url>spec/<capability>`.

   Done when the user has the URL.

5. Leave the server running. Each open page reloads when a file it shows changes. Stop the server with TaskStop when the user asks, or before you start a second one. A viewer that already runs serves new changes and documents too, so give the user its URL instead of a second viewer.

The tailnet URL works only on devices of the user's tailnet. `tailscale serve` sends each request to the viewer on 127.0.0.1. The viewer removes that entry when it stops through TaskStop, Ctrl+C or a hangup. A `kill -9` leaves the entry. The next viewer on the same port takes it over, and this command removes it:

```bash
tailscale serve --https=<port> off
```

When the command fails, give the user its message:

- `no openspec/ at or above <folder>, and no git repo`: run the command from the project, or name it with `--root <folder>`.
- `port <n> is in use`: this happens only with `--port`. Run it again without `--port`.
- `--tailnet needs tailscale: <reason>`: Tailscale is not installed, not connected, or gives the machine no DNS name. The reason says which. The viewer did not start.
- `--tailnet: tailscale serve already uses port <n> for <target>`: another service has that port on the tailnet. Run it again with another `--port`.
- `--tailnet: tailscale serve gave no answer in 15 seconds. It said: ...`: Tailscale waits for a step on its side, such as turning on HTTPS for the tailnet. Give the user the text and any link it holds.
