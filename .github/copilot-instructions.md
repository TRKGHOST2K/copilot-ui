# Copilot Instructions

## Project Overview

`copilot-ui` is an Electron desktop app that embeds a full PTY terminal (via `node-pty` + `xterm.js`) alongside a tabbed notes panel. The terminal runs PowerShell on Windows. The notes panel lets users draft text and inject it directly into the terminal's stdin via the "Insert into chat" button.

## Architecture

The app follows standard Electron main/renderer process separation:

- **`main.js`** — Main process. Spawns the PTY shell (`node-pty`), manages the `notes.json` persistence file (stored in Electron's `userData` folder), and wires IPC channels between the PTY and the renderer.
- **`renderer.js`** — Renderer process. Owns the xterm.js terminal UI, the tabbed notes state (`notes[]` array with `{ id, title, content }`), and all DOM interaction. Uses `ipcRenderer` to communicate with main.
- **`index.html`** — Single-page layout with two top-level panes: `#terminal-pane` and `#right-column`, separated by `#resize-handle`. The right column is itself a vertical flex container holding `#notes-pane`, `#vert-resize-handle`, and `#sessions-pane`.
- **`styles.css`** — All styling via CSS custom properties defined on `:root`. Dark VS Code–style theme.

### IPC Channels

| Channel | Direction | Purpose |
|---|---|---|
| `terminal-data` | main → renderer | PTY stdout/stderr bytes |
| `terminal-input` | renderer → main | Keystrokes or injected note text |
| `terminal-resize` | renderer → main | Terminal dimensions after resize |
| `terminal-exit` | main → renderer | PTY process exited |
| `notes-load` | renderer → main (invoke) | Load persisted notes from disk |
| `notes-save` | renderer → main | Persist notes to disk |
| `sessions-load` | renderer → main (invoke) | Query `~/.copilot/session-store.db` for recent sessions |

## Configuration

The app reads `config.json` (located next to `main.js`) on startup. This file controls the terminal's initial working directory and optional auto-run command.

```json
{
  "terminalCwd": "C:\\copilot",
  "autoRunCommand": "copilot"
}
```

| Key | Default | Description |
|---|---|---|
| `terminalCwd` | `os.homedir()` | Directory the terminal opens in |
| `autoRunCommand` | _(none)_ | Command sent automatically once the first shell prompt appears. Remove or set to `null` for a plain shell. |

`config.json` is intentionally not committed (add to `.gitignore` if needed) so each user can configure their own paths.

## Running

```
npm start
```

Requires Electron and `node-pty` (native module — must be rebuilt for the installed Electron version if needed).

## Key Conventions

- **Notes are persisted** to `app.getPath('userData')/notes.json` on every keystroke (auto-save). There is no explicit save action.
- **Notes state lives entirely in renderer.js** as the `notes[]` array and `activeId`. Main process only reads/writes JSON to disk.
- **`nodeIntegration: true` / `contextIsolation: false`** — The renderer has direct access to Node.js APIs. This is intentional for simplicity; do not introduce a preload script without rethinking the IPC layer.
- **xterm.js modules are loaded via direct paths** to `node_modules/` (not via bundler). Keep this pattern when adding xterm addons.
- **Resizable split pane** is implemented manually with `mousedown`/`mousemove`/`mouseup` on `#resize-handle`. Min widths: terminal 300px, notes 220px.
- **CSS theming** uses custom properties on `:root` — always use `var(--token)` rather than hard-coded colors.
