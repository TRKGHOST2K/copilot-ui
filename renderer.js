const { ipcRenderer } = require('electron');
const { Terminal } = require('./node_modules/@xterm/xterm/lib/xterm.js');
const { FitAddon } = require('./node_modules/@xterm/addon-fit/lib/addon-fit.js');

// ─── Terminal Setup ───────────────────────────────────────────────
const term = new Terminal({
  cursorBlink: true,
  fontSize: 14,
  fontFamily: "'Cascadia Code', 'Consolas', monospace",
  theme: {
    background: '#000000',
    foreground: '#d4d4d4',
    cursor: '#aeafad',
    black: '#1e1e1e', red: '#f44747', green: '#6a9955',
    yellow: '#d7ba7d', blue: '#569cd6', magenta: '#c586c0',
    cyan: '#4ec9b0', white: '#d4d4d4',
    brightBlack: '#808080', brightRed: '#f44747', brightGreen: '#b5cea8',
    brightYellow: '#dcdcaa', brightBlue: '#9cdcfe', brightMagenta: '#c586c0',
    brightCyan: '#4ec9b0', brightWhite: '#ffffff',
  },
  allowProposedApi: true,
});

const fitAddon = new FitAddon();
term.loadAddon(fitAddon);
term.open(document.getElementById('terminal-container'));
fitAddon.fit();

// Fit on window resize
const resizeObserver = new ResizeObserver(() => {
  fitAddon.fit();
  ipcRenderer.send('terminal-resize', { cols: term.cols, rows: term.rows });
});
resizeObserver.observe(document.getElementById('terminal-container'));

// Send keystrokes to pty
term.onData((data) => ipcRenderer.send('terminal-input', data));

// Receive pty output
ipcRenderer.on('terminal-data', (_event, data) => term.write(data));

ipcRenderer.on('terminal-exit', () => {
  term.write('\r\n\x1b[33m[Process exited. Close the window to quit.]\x1b[0m\r\n');
});

// ─── Notes State ─────────────────────────────────────────────────
let notes = [];
let activeId = null;

async function initNotes() {
  notes = await ipcRenderer.invoke('notes-load');
  if (!notes || notes.length === 0) {
    notes = [{ id: Date.now(), title: 'Note 1', content: '' }];
  }
  activeId = notes[0].id;
  renderTabs();
  renderContent();
}

function persist() {
  ipcRenderer.send('notes-save', notes);
}

function getActive() {
  return notes.find(n => n.id === activeId);
}

// ─── Tabs ─────────────────────────────────────────────────────────
function renderTabs() {
  const bar = document.getElementById('tab-bar');
  bar.innerHTML = '';
  notes.forEach(note => {
    const tab = document.createElement('div');
    tab.className = 'tab' + (note.id === activeId ? ' active' : '');
    tab.textContent = note.title;
    tab.title = note.title;
    tab.dataset.id = note.id;

    // Click to activate
    tab.addEventListener('click', () => {
      saveCurrentContent();
      activeId = note.id;
      renderTabs();
      renderContent();
    });

    // Double-click to rename
    tab.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startRename(tab, note);
    });

    bar.appendChild(tab);
  });
}

function startRename(tab, note) {
  tab.classList.add('editing');
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'tab-input';
  input.value = note.title;
  tab.textContent = '';
  tab.appendChild(input);
  input.focus();
  input.select();

  function commit() {
    const newTitle = input.value.trim() || note.title;
    note.title = newTitle;
    persist();
    renderTabs();
  }

  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commit();
    if (e.key === 'Escape') renderTabs();
  });
}

function renderContent() {
  const note = getActive();
  const textarea = document.getElementById('note-content');
  textarea.value = note ? note.content : '';
  textarea.disabled = !note;
}

function saveCurrentContent() {
  const note = getActive();
  if (note) {
    note.content = document.getElementById('note-content').value;
    persist();
  }
}

// Auto-save as user types
document.getElementById('note-content').addEventListener('input', () => {
  const note = getActive();
  if (note) {
    note.content = document.getElementById('note-content').value;
    persist();
  }
});

// ─── Add / Delete ─────────────────────────────────────────────────
document.getElementById('rename-tab-btn').addEventListener('click', () => {
  const note = getActive();
  if (!note) return;
  const tab = document.querySelector('.tab.active');
  if (tab) startRename(tab, note);
});

document.getElementById('add-tab-btn').addEventListener('click', () => {
  saveCurrentContent();
  const idx = notes.length + 1;
  const newNote = { id: Date.now(), title: `Note ${idx}`, content: '' };
  notes.push(newNote);
  activeId = newNote.id;
  persist();
  renderTabs();
  renderContent();
});

document.getElementById('delete-tab-btn').addEventListener('click', () => {
  if (notes.length <= 1) {
    // Just clear content
    const note = getActive();
    if (note) { note.content = ''; persist(); renderContent(); }
    return;
  }
  saveCurrentContent();
  const idx = notes.findIndex(n => n.id === activeId);
  notes.splice(idx, 1);
  activeId = notes[Math.max(0, idx - 1)].id;
  persist();
  renderTabs();
  renderContent();
});

// ─── Insert into Chat ─────────────────────────────────────────────
document.getElementById('insert-btn').addEventListener('click', () => {
  const note = getActive();
  if (!note || !note.content.trim()) return;
  // Write the note content to the terminal's stdin
  ipcRenderer.send('terminal-input', note.content);
  term.focus();
});

// ─── Resizable Split (horizontal: terminal | right-column) ───────
const handle = document.getElementById('resize-handle');
const termPane = document.getElementById('terminal-pane');
const rightCol = document.getElementById('right-column');
let isResizing = false;
let startX = 0;
let startTermWidth = 0;
let startRightWidth = 0;

handle.addEventListener('mousedown', (e) => {
  isResizing = true;
  startX = e.clientX;
  startTermWidth = termPane.getBoundingClientRect().width;
  startRightWidth = rightCol.getBoundingClientRect().width;
  handle.classList.add('dragging');
  document.body.style.cursor = 'col-resize';
  document.body.style.userSelect = 'none';
});

document.addEventListener('mousemove', (e) => {
  if (!isResizing) return;
  const dx = e.clientX - startX;
  const totalWidth = startTermWidth + startRightWidth;
  let newTermWidth = startTermWidth + dx;
  let newRightWidth = startRightWidth - dx;

  // Enforce min widths
  if (newTermWidth < 300) { newTermWidth = 300; newRightWidth = totalWidth - 300; }
  if (newRightWidth < 220) { newRightWidth = 220; newTermWidth = totalWidth - 220; }

  termPane.style.flex = `0 0 ${newTermWidth}px`;
  rightCol.style.flex = `0 0 ${newRightWidth}px`;

  fitAddon.fit();
  ipcRenderer.send('terminal-resize', { cols: term.cols, rows: term.rows });
});

document.addEventListener('mouseup', () => {
  if (isResizing) {
    isResizing = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }
});

// ─── Sessions ─────────────────────────────────────────────────────
async function initSessions() {
  await loadSessions();

  document.getElementById('refresh-sessions-btn').addEventListener('click', loadSessions);
}

async function loadSessions() {
  const list = document.getElementById('sessions-list');
  list.innerHTML = '<div class="sessions-loading">Loading…</div>';
  const sessions = await ipcRenderer.invoke('sessions-load');
  list.innerHTML = '';
  if (!sessions.length) {
    list.innerHTML = '<div class="sessions-empty">No sessions found.</div>';
    return;
  }
  sessions.forEach(s => {
    const item = document.createElement('div');
    item.className = 'session-item';

    const label = document.createElement('div');
    label.className = 'session-summary';
    label.textContent = s.summary || '(no summary)';
    label.title = s.id;

    const date = document.createElement('div');
    date.className = 'session-date';
    date.textContent = formatSessionDate(s.created_at);

    item.appendChild(label);
    item.appendChild(date);

    // Click to resume the session in the terminal
    item.addEventListener('click', () => {
      ipcRenderer.send('terminal-input', `/resume ${s.id}\r`);
      term.focus();
    });

    list.appendChild(item);
  });
}

function formatSessionDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// ─── Vertical Resize (notes | sessions) ──────────────────────────
const vertHandle = document.getElementById('vert-resize-handle');
const notesPane = document.getElementById('notes-pane');
const sessionsPane = document.getElementById('sessions-pane');
let isVertResizing = false;
let startY = 0;
let startNotesHeight = 0;
let startSessionsHeight = 0;

vertHandle.addEventListener('mousedown', (e) => {
  isVertResizing = true;
  startY = e.clientY;
  startNotesHeight = notesPane.getBoundingClientRect().height;
  startSessionsHeight = sessionsPane.getBoundingClientRect().height;
  vertHandle.classList.add('dragging');
  document.body.style.cursor = 'row-resize';
  document.body.style.userSelect = 'none';
});

document.addEventListener('mousemove', (e) => {
  if (!isVertResizing) return;
  const dy = e.clientY - startY;
  const totalH = startNotesHeight + startSessionsHeight;
  let newNotesH = startNotesHeight + dy;
  let newSessionsH = startSessionsHeight - dy;

  if (newNotesH < 120) { newNotesH = 120; newSessionsH = totalH - 120; }
  if (newSessionsH < 80) { newSessionsH = 80; newNotesH = totalH - 80; }

  notesPane.style.flex = `0 0 ${newNotesH}px`;
  sessionsPane.style.flex = `0 0 ${newSessionsH}px`;
});

document.addEventListener('mouseup', () => {
  if (isVertResizing) {
    isVertResizing = false;
    vertHandle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }
});
initNotes();
initSessions();
term.focus();
