const tauriApi = window.__TAURI__;
const invoke = tauriApi && tauriApi.core ? tauriApi.core.invoke : null;
const openDialog = tauriApi && tauriApi.dialog ? tauriApi.dialog.open : null;
const listenEvent = tauriApi && tauriApi.event ? tauriApi.event.listen : null;
const checkUpdate = tauriApi && tauriApi.updater ? tauriApi.updater.check : null;

const state = {
  repoPath: localStorage.getItem("simplegit_last_repo") || "",
  diffMode: "inline",
  historyMode: "log",
  selectedCommit: null,
  selectedFile: null,
  lastDiffRaw: "",
  expandedDirs: new Set(),
  pendingDiscard: null,
  pendingResetCommit: null,
  commits: [],
  reflog: [],
  changedCount: 0,
  isRefreshing: false,
  pendingRefresh: false,
  lastRefreshAt: 0,
  watcherActive: false,
};

const $ = (id) => document.getElementById(id);

const SVG_SUN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"></path></svg>';
const SVG_MOON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>';
const SVG_FOLDER_CLOSED =
  '<svg viewBox="0 0 24 24" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"></path></svg>';
const SVG_FOLDER_OPEN =
  '<svg viewBox="0 0 24 24" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4l2 2h9a2 2 0 0 1 2 2v1"></path><path d="M5 19h14a2 2 0 0 0 1.9-1.37L22 12H7l-1.9 5.63A2 2 0 0 0 5 19z"></path></svg>';
const SVG_FILE =
  '<svg class="file-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>';

const LANE_COLORS = ["#5b8cff", "#3fb950", "#f2cc60", "#bc8cff", "#ff7b72", "#39c5cf"];

const EXT_META = {
  js: { label: "JS", cls: "ext-js" },
  mjs: { label: "JS", cls: "ext-js" },
  jsx: { label: "JS", cls: "ext-js" },
  ts: { label: "TS", cls: "ext-ts" },
  tsx: { label: "TS", cls: "ext-ts" },
  rs: { label: "RS", cls: "ext-rs" },
  py: { label: "PY", cls: "ext-py" },
  css: { label: "#", cls: "ext-css" },
  html: { label: "<>", cls: "ext-html" },
  json: { label: "{}", cls: "ext-json" },
  toml: { label: "TM", cls: "ext-toml" },
  svg: { label: "S", cls: "ext-svg" },
  md: { label: "M", cls: "ext-md" },
  sh: { label: "$", cls: "ext-sh" },
};

const STATUS_LABELS = {
  M: "Modificado",
  A: "Adicionado",
  D: "Removido",
  U: "Novo (não rastreado)",
  R: "Renomeado",
  C: "Copiado",
};

const STATUS_SHORT = {
  M: "MOD",
  A: "ADD",
  D: "DEL",
  U: "NOVO",
  R: "REN",
  C: "COP",
};

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showToast(msg, isError = false) {
  const t = $("toast");
  t.textContent = String(msg);
  t.classList.toggle("toast-error", Boolean(isError));
  t.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    t.hidden = true;
  }, 3500);
}

function requireBackend() {
  if (!invoke) {
    showToast("API do Tauri indisponível. Rode o app pelo Tauri.", true);
    return false;
  }
  return true;
}

function applyTheme(theme) {
  const next = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  $("btn-theme").innerHTML = next === "dark" ? SVG_SUN : SVG_MOON;
  $("btn-theme").title = next === "dark" ? "Mudar para tema claro" : "Mudar para tema escuro";
  localStorage.setItem("simplegit_theme", next);
}

function createFileIcon(fileName) {
  const ext = fileName.includes(".") ? fileName.split(".").pop().toLowerCase() : "";
  const meta = EXT_META[ext];
  const span = document.createElement("span");
  span.className = `file-icon ${meta ? meta.cls : "ext-default"}`;
  if (meta) {
    span.textContent = meta.label;
  } else {
    span.innerHTML = SVG_FILE;
  }
  return span;
}

const STATUS_PRIORITY = ["D", "M", "A", "U", "R", "C"];

function collectFolderStats(node) {
  let count = 0;
  const statuses = new Set();

  for (const f of node.files) {
    if (!f.status) continue;
    count++;
    statuses.add(f.status);
  }

  for (const dir of Object.values(node.dirs)) {
    const child = collectFolderStats(dir);
    count += child.count;
    for (const st of child.statuses) {
      statuses.add(st);
    }
  }

  let primary = "M";
  for (const st of STATUS_PRIORITY) {
    if (statuses.has(st)) {
      primary = st;
      break;
    }
  }

  return { count, statuses, primary };
}

function buildTree(entries) {
  const root = { name: "", dirs: {}, files: [] };
  for (const entry of entries) {
    const parts = entry.path.split("/");
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const d = parts[i];
      if (!cur.dirs[d]) {
        cur.dirs[d] = { name: d, dirs: {}, files: [] };
      }
      cur = cur.dirs[d];
    }
    cur.files.push({ ...entry, fileName: parts[parts.length - 1] });
  }
  return root;
}

function isSameFileSelection(a, b) {
  if (!a || !b) return false;
  return (
    a.path === b.path &&
    (a.commitHash || null) === (b.commitHash || null)
  );
}

function renderTree(container, entries, options = {}) {
  container.innerHTML = "";

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "tree-empty";
    empty.textContent = options.emptyText || "Nenhum arquivo";
    container.appendChild(empty);
    return;
  }

  const root = buildTree(entries);

  function renderNode(node, parentEl, prefix) {
    const dirNames = Object.keys(node.dirs).sort((a, b) => a.localeCompare(b));
    for (const d of dirNames) {
      const dirPath = prefix ? `${prefix}/${d}` : d;
      const key = `${container.id}:${dirPath}`;
      const isExpanded = state.expandedDirs.has(key);
      const isCollapsed = !isExpanded;

      const folderStats = isCollapsed ? collectFolderStats(node.dirs[d]) : null;
      const row = document.createElement("div");
      row.className = "tree-row";

      const caret = document.createElement("span");
      caret.className = "caret";
      caret.textContent = isCollapsed ? "▸" : "▾";
      row.appendChild(caret);

      const icon = document.createElement("span");
      icon.className = isCollapsed ? "folder-icon" : "folder-icon expanded";
      icon.innerHTML = isCollapsed ? SVG_FOLDER_CLOSED : SVG_FOLDER_OPEN;
      row.appendChild(icon);

      const nameEl = document.createElement("span");
      nameEl.className = "tree-name";
      nameEl.title = dirPath;
      nameEl.textContent = d;
      row.appendChild(nameEl);

      if (isCollapsed && folderStats && folderStats.count > 0) {
        const meta = document.createElement("span");
        meta.className = "folder-meta";
        const orderedStatuses = STATUS_PRIORITY.filter((s) => folderStats.statuses.has(s));
        const statusNames = orderedStatuses.map((s) => STATUS_LABELS[s] || s).join(", ");
        meta.title = `${folderStats.count} arquivo(s) com alteração (${statusNames})`;

        const dots = document.createElement("span");
        dots.className = "folder-dots";
        for (const st of orderedStatuses) {
          const dot = document.createElement("span");
          dot.className = `folder-dot dot-${st}`;
          dots.appendChild(dot);
        }
        meta.appendChild(dots);

        const count = document.createElement("span");
        count.className = `folder-count count-${folderStats.primary}`;
        count.textContent = String(folderStats.count);
        meta.appendChild(count);

        row.appendChild(meta);
      }

      row.addEventListener("click", () => {
        if (isExpanded) state.expandedDirs.delete(key);
        else state.expandedDirs.add(key);
        renderTree(container, entries, options);
      });

      parentEl.appendChild(row);

      if (!isCollapsed) {
        const children = document.createElement("div");
        children.className = "tree-children";
        renderNode(node.dirs[d], children, dirPath);
        parentEl.appendChild(children);
      }
    }

    const sortedFiles = [...node.files].sort((a, b) => a.fileName.localeCompare(b.fileName));
    for (const f of sortedFiles) {
      const row = document.createElement("div");
      row.className = "tree-row";

      const candidate = {
        path: f.path,
        staged: f.staged,
        status: f.status,
        commitHash: options.commitHash || null,
      };
      if (isSameFileSelection(state.selectedFile, candidate)) {
        row.classList.add("selected");
      }

      row.appendChild(createFileIcon(f.fileName));

      const nameEl = document.createElement("span");
      nameEl.className = "tree-name";
      if (f.status === "M") nameEl.classList.add("is-modified");
      else if (f.status === "D") nameEl.classList.add("is-deleted");
      else if (f.status === "A") nameEl.classList.add("is-added");
      else if (f.status === "U") nameEl.classList.add("is-untracked");
      else if (f.status === "R" || f.status === "C") nameEl.classList.add("is-renamed");
      nameEl.title = f.status ? `${f.path} — ${STATUS_LABELS[f.status] || f.status}` : f.path;
      nameEl.textContent = f.fileName;
      row.appendChild(nameEl);

      if (!options.readOnly) {
        const actions = document.createElement("div");
        actions.className = "tree-actions";

        if (f.status !== "D") {
          const btnOpen = document.createElement("button");
          btnOpen.className = "inline-btn";
          btnOpen.type = "button";
          btnOpen.title = "Abrir com app do sistema";
          btnOpen.textContent = "↗";
          btnOpen.addEventListener("click", (e) => {
            e.stopPropagation();
            openFileInSystem(f);
          });
          actions.appendChild(btnOpen);
        }

        if (f.status) {
          const btnDiscard = document.createElement("button");
          btnDiscard.className = "inline-btn";
          btnDiscard.type = "button";
          btnDiscard.title = "Descartar alterações";
          btnDiscard.textContent = "↺";
          btnDiscard.addEventListener("click", (e) => {
            e.stopPropagation();
            openDiscardModal(f);
          });
          actions.appendChild(btnDiscard);
        }

        row.appendChild(actions);
      }

      if (f.status) {
        const badge = document.createElement("span");
        badge.className = `status-badge status-${f.status}`;
        badge.textContent = STATUS_SHORT[f.status] || f.status;
        badge.title = STATUS_LABELS[f.status] || f.status;
        row.appendChild(badge);
      }

      row.addEventListener("click", async () => {
        state.selectedFile = candidate;
        renderActiveTrees();
        await loadDiff();
      });

      row.addEventListener("dblclick", async (e) => {
        e.stopPropagation();
        await openFileInSystem(candidate);
      });

      parentEl.appendChild(row);
    }
  }

  renderNode(root, container, "");
}

let lastTreeEntries = [];
let lastChanges = [];
let lastCommitFiles = [];

function mergeStatusEntries(entries) {
  const byPath = new Map();
  for (const entry of entries) {
    const existing = byPath.get(entry.path);
    if (!existing) {
      byPath.set(entry.path, { ...entry });
      continue;
    }
    if (!entry.staged) {
      existing.staged = false;
      existing.status = entry.status;
    }
  }
  return [...byPath.values()];
}

function renderChangesSummary(entries) {
  const wrap = $("changes-summary");
  wrap.innerHTML = "";
  if (!entries.length) {
    wrap.hidden = true;
    return;
  }

  const counts = {};
  for (const e of entries) {
    if (!e.status) continue;
    counts[e.status] = (counts[e.status] || 0) + 1;
  }

  for (const st of STATUS_PRIORITY) {
    if (!counts[st]) continue;
    const chip = document.createElement("span");
    chip.className = `summary-chip chip-${st}`;
    chip.textContent = `${counts[st]} ${STATUS_SHORT[st] || st}`;
    chip.title = `${counts[st]} arquivo(s) — ${STATUS_LABELS[st] || st}`;
    wrap.appendChild(chip);
  }
  wrap.hidden = false;
}

function renderFlatChanges(container, entries, options = {}) {
  container.innerHTML = "";

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "tree-empty";
    empty.textContent = options.emptyText || "Nenhuma alteração pendente";
    container.appendChild(empty);
    return;
  }

  for (const f of entries) {
    const parts = f.path.split("/");
    const fileName = parts.pop();
    const dirName = parts.join("/");

    const row = document.createElement("div");
    row.className = "change-row";

    const candidate = {
      path: f.path,
      staged: f.staged,
      status: f.status,
      commitHash: options.commitHash || null,
    };
    if (isSameFileSelection(state.selectedFile, candidate)) {
      row.classList.add("selected");
    }

    row.appendChild(createFileIcon(fileName));

    const meta = document.createElement("div");
    meta.className = "change-meta";

    const nameEl = document.createElement("span");
    nameEl.className = "change-file";
    if (f.status === "M") nameEl.classList.add("is-modified");
    else if (f.status === "D") nameEl.classList.add("is-deleted");
    else if (f.status === "A") nameEl.classList.add("is-added");
    else if (f.status === "U") nameEl.classList.add("is-untracked");
    else if (f.status === "R" || f.status === "C") nameEl.classList.add("is-renamed");
    nameEl.title = `${f.path} — ${STATUS_LABELS[f.status] || f.status}`;
    nameEl.textContent = fileName;
    meta.appendChild(nameEl);

    if (dirName) {
      const dirEl = document.createElement("span");
      dirEl.className = "change-dir";
      dirEl.textContent = dirName;
      meta.appendChild(dirEl);
    }

    row.appendChild(meta);

    if (!options.readOnly) {
      const actions = document.createElement("div");
      actions.className = "tree-actions";

      if (f.status !== "D") {
        const btnOpen = document.createElement("button");
        btnOpen.className = "inline-btn";
        btnOpen.type = "button";
        btnOpen.title = "Abrir com app do sistema";
        btnOpen.textContent = "↗";
        btnOpen.addEventListener("click", (e) => {
          e.stopPropagation();
          openFileInSystem(f);
        });
        actions.appendChild(btnOpen);
      }

      const btnDiscard = document.createElement("button");
      btnDiscard.className = "inline-btn";
      btnDiscard.type = "button";
      btnDiscard.title = "Descartar alterações";
      btnDiscard.textContent = "↺";
      btnDiscard.addEventListener("click", (e) => {
        e.stopPropagation();
        openDiscardModal(f);
      });
      actions.appendChild(btnDiscard);

      row.appendChild(actions);
    }

    if (f.status) {
      const badge = document.createElement("span");
      badge.className = `status-badge status-${f.status}`;
      badge.textContent = STATUS_SHORT[f.status] || f.status;
      badge.title = STATUS_LABELS[f.status] || f.status;
      row.appendChild(badge);
    }

    row.addEventListener("click", async () => {
      state.selectedFile = candidate;
      renderActiveTrees();
      await loadDiff();
    });

    row.addEventListener("dblclick", async (e) => {
      e.stopPropagation();
      await openFileInSystem(candidate);
    });

    container.appendChild(row);
  }
}

function renderActiveTrees() {
  renderTree($("repo-tree-list"), lastTreeEntries, {
    emptyText: "Nenhum arquivo no repositório",
  });
  renderChangesSummary(lastChanges);
  renderFlatChanges($("changes-list"), lastChanges, {
    emptyText: "Nenhuma alteração pendente",
  });
  if (state.selectedCommit) {
    renderFlatChanges($("commit-files-list"), lastCommitFiles, {
      readOnly: true,
      commitHash: state.selectedCommit,
      emptyText: "Nenhum arquivo neste commit",
    });
  }
}

async function openFileInSystem(file) {
  if (!file || !state.repoPath) return;
  if (file.status === "D") {
    showToast("Este arquivo foi removido e não está mais no disco.", true);
    return;
  }
  if (!requireBackend()) return;
  try {
    await invoke("open_file_default", {
      repoPath: state.repoPath,
      filePath: file.path,
    });
  } catch (err) {
    showToast(String(err), true);
  }
}

function openDiscardModal(file) {
  state.pendingResetCommit = null;
  state.pendingDiscard = file;
  const isUntracked = file.status === "U";
  $("confirm-title").textContent = isUntracked ? "Apagar arquivo não rastreado?" : "Descartar alterações?";
  $("confirm-body").textContent = isUntracked
    ? "Este arquivo ainda não está no Git. Confirmar vai apagar o arquivo do disco."
    : "As alterações não preparadas deste arquivo serão revertidas para o último estado salvo.";
  $("confirm-path").textContent = file.path;
  $("btn-confirm-ok").textContent = "Descartar";
  $("confirm-modal").hidden = false;
  $("btn-confirm-cancel").focus();
}

function openResetCommitModal(commit) {
  state.pendingDiscard = null;
  state.pendingResetCommit = commit;
  $("confirm-title").textContent = "Reverter para este commit?";
  $("confirm-body").textContent =
    "A branch atual voltará para este commit. Alterações locais e commits posteriores serão descartados.";
  $("confirm-path").textContent = `${commit.short_hash} · ${commit.message}`;
  $("btn-confirm-ok").textContent = "Reverter";
  $("confirm-modal").hidden = false;
  $("btn-confirm-cancel").focus();
}

function closeDiscardModal() {
  state.pendingDiscard = null;
  state.pendingResetCommit = null;
  $("confirm-modal").hidden = true;
}

async function runAction(cmd, args) {
  if (!requireBackend()) return false;
  try {
    await invoke(cmd, args);
    await refreshAll();
    return true;
  } catch (err) {
    showToast(String(err), true);
    return false;
  }
}

function computeGraphLayout(commits) {
  const activeLanes = [];
  const positions = new Map();
  let maxLanes = 1;

  commits.forEach((c, idx) => {
    let lane = activeLanes.indexOf(c.hash);
    if (lane === -1) {
      lane = activeLanes.indexOf(null);
      if (lane === -1) {
        lane = activeLanes.length;
        activeLanes.push(c.hash);
      } else {
        activeLanes[lane] = c.hash;
      }
    }

    positions.set(c.hash, { idx, lane });

    // Se houver outras lanes apontando para este mesmo commit, libera-as (convergência)
    for (let i = 0; i < activeLanes.length; i++) {
      if (i !== lane && activeLanes[i] === c.hash) {
        activeLanes[i] = null;
      }
    }

    if (c.parents.length === 0) {
      activeLanes[lane] = null;
    } else {
      activeLanes[lane] = c.parents[0];
      for (let i = 1; i < c.parents.length; i++) {
        const p = c.parents[i];
        if (!activeLanes.includes(p)) {
          const free = activeLanes.indexOf(null);
          if (free === -1) activeLanes.push(p);
          else activeLanes[free] = p;
        }
      }
    }

    while (activeLanes.length && activeLanes[activeLanes.length - 1] === null) {
      activeLanes.pop();
    }

    maxLanes = Math.max(maxLanes, activeLanes.length, lane + 1);
  });

  return { positions, maxLanes };
}

function parseRefs(refsRaw) {
  if (!refsRaw || !refsRaw.trim()) return [];
  return refsRaw
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((ref) => {
      if (ref.startsWith("HEAD -> ")) {
        return { text: ref.slice(8), cls: "ref-badge" };
      }
      if (ref.startsWith("tag: ")) {
        return { text: ref.slice(5), cls: "ref-badge ref-tag" };
      }
      if (ref.includes("/")) {
        return { text: ref, cls: "ref-badge ref-remote" };
      }
      return { text: ref, cls: "ref-badge" };
    });
}

function renderReflog(entries) {
  const container = $("commit-graph-container");
  container.innerHTML = "";

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "graph-empty";
    empty.textContent = "Nenhuma entrada no reflog ainda.";
    container.appendChild(empty);
    return;
  }

  entries.forEach((item) => {
    const row = document.createElement("div");
    row.className = "reflog-row";

    const top = document.createElement("div");
    top.className = "commit-top";

    const msg = document.createElement("span");
    msg.className = "commit-msg";
    msg.textContent = item.action;
    top.appendChild(msg);

    const actions = document.createElement("div");
    actions.className = "commit-actions";
    const btnReset = document.createElement("button");
    btnReset.className = "inline-btn";
    btnReset.type = "button";
    btnReset.title = "Voltar para este estado";
    btnReset.textContent = "↺";
    btnReset.addEventListener("click", (e) => {
      e.stopPropagation();
      openResetCommitModal({
        hash: item.hash,
        short_hash: item.short_hash,
        message: `${item.selector} · ${item.action}`,
      });
    });
    actions.appendChild(btnReset);
    top.appendChild(actions);

    const sub = document.createElement("div");
    sub.className = "commit-sub";
    const hashSpan = document.createElement("span");
    hashSpan.className = "commit-hash";
    hashSpan.textContent = item.short_hash;
    hashSpan.title = `Clique para copiar o hash (${item.hash})`;
    hashSpan.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(item.short_hash);
        showToast(`Hash ${item.short_hash} copiado!`);
      } catch {
        showToast("Não foi possível copiar o hash.", true);
      }
    });
    sub.appendChild(hashSpan);

    const selSpan = document.createElement("span");
    selSpan.className = "reflog-selector";
    selSpan.textContent = ` ${item.selector}`;
    sub.appendChild(selSpan);

    sub.appendChild(document.createTextNode(` · ${item.date}`));

    row.appendChild(top);
    row.appendChild(sub);
    container.appendChild(row);
  });
}

function renderHistoryView() {
  if (state.historyMode === "reflog") {
    renderReflog(state.reflog);
  } else {
    renderCommitGraph(state.commits);
  }
}

function renderCommitGraph(commits) {
  const container = $("commit-graph-container");
  container.innerHTML = "";

  if (!commits.length) {
    const empty = document.createElement("div");
    empty.className = "graph-empty";
    empty.textContent = "Nenhum commit ainda neste repositório.";
    container.appendChild(empty);
    return;
  }

  const rowHeight = 48;
  const laneWidth = 16;
  const padLeft = 18;
  const { positions, maxLanes } = computeGraphLayout(commits);
  const graphWidth = Math.max(40, padLeft + Math.min(maxLanes, 8) * laneWidth + 8);
  const totalHeight = commits.length * rowHeight;

  const canvas = document.createElement("div");
  canvas.className = "graph-canvas";
  canvas.style.height = `${totalHeight}px`;

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "graph-svg");
  svg.setAttribute("width", String(graphWidth));
  svg.setAttribute("height", String(totalHeight));

  const edgesGroup = document.createElementNS(svgNS, "g");
  const nodesGroup = document.createElementNS(svgNS, "g");

  commits.forEach((c) => {
    const cur = positions.get(c.hash);
    if (!cur) return;
    const cx = padLeft + Math.min(cur.lane, 7) * laneWidth;
    const cy = cur.idx * rowHeight + rowHeight / 2;
    const color = LANE_COLORS[cur.lane % LANE_COLORS.length];

    c.parents.forEach((pid) => {
      const parentPos = positions.get(pid);
      if (!parentPos) {
        const stub = document.createElementNS(svgNS, "line");
        stub.setAttribute("x1", String(cx));
        stub.setAttribute("y1", String(cy));
        stub.setAttribute("x2", String(cx));
        stub.setAttribute("y2", String(Math.min(totalHeight, cy + rowHeight)));
        stub.setAttribute("stroke", color);
        stub.setAttribute("stroke-width", "2");
        stub.setAttribute("stroke-dasharray", "3 3");
        stub.setAttribute("stroke-opacity", "0.55");
        edgesGroup.appendChild(stub);
        return;
      }

      const px = padLeft + Math.min(parentPos.lane, 7) * laneWidth;
      const py = parentPos.idx * rowHeight + rowHeight / 2;
      const strokeColor =
        parentPos.lane > cur.lane
          ? LANE_COLORS[parentPos.lane % LANE_COLORS.length]
          : color;

      if (cx === px) {
        const line = document.createElementNS(svgNS, "line");
        line.setAttribute("x1", String(cx));
        line.setAttribute("y1", String(cy));
        line.setAttribute("x2", String(px));
        line.setAttribute("y2", String(py));
        line.setAttribute("stroke", strokeColor);
        line.setAttribute("stroke-width", "2");
        line.setAttribute("stroke-opacity", "0.85");
        edgesGroup.appendChild(line);
      } else {
        const path = document.createElementNS(svgNS, "path");
        const midY = cy + Math.min(rowHeight * 0.65, (py - cy) * 0.5);
        path.setAttribute("d", `M ${cx} ${cy} C ${cx} ${midY}, ${px} ${midY}, ${px} ${py}`);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", strokeColor);
        path.setAttribute("stroke-width", "2");
        path.setAttribute("stroke-opacity", "0.85");
        edgesGroup.appendChild(path);
      }
    });

    const node = document.createElementNS(svgNS, "circle");
    node.setAttribute("cx", String(cx));
    node.setAttribute("cy", String(cy));
    node.setAttribute("r", "4.5");
    node.setAttribute("fill", color);
    node.setAttribute("stroke", "var(--bg)");
    node.setAttribute("stroke-width", "1.8");
    nodesGroup.appendChild(node);
  });

  svg.appendChild(edgesGroup);
  svg.appendChild(nodesGroup);
  canvas.appendChild(svg);

  commits.forEach((c, idx) => {
    const row = document.createElement("div");
    row.className = "commit-row";
    if (state.selectedCommit === c.hash) row.classList.add("selected");
    row.style.top = `${idx * rowHeight}px`;
    row.style.paddingLeft = `${graphWidth + 4}px`;

    const top = document.createElement("div");
    top.className = "commit-top";

    const msg = document.createElement("span");
    msg.className = "commit-msg";
    msg.textContent = c.message;
    top.appendChild(msg);

    const refs = parseRefs(c.refs);
    if (refs.length) {
      const refsWrap = document.createElement("span");
      refsWrap.className = "commit-refs";
      refs.slice(0, 3).forEach((r) => {
        const chip = document.createElement("span");
        chip.className = r.cls;
        chip.textContent = r.text;
        refsWrap.appendChild(chip);
      });
      top.appendChild(refsWrap);
    }

    const actions = document.createElement("div");
    actions.className = "commit-actions";
    const btnReset = document.createElement("button");
    btnReset.className = "inline-btn";
    btnReset.type = "button";
    btnReset.title = "Reverter para este commit";
    btnReset.textContent = "↺";
    btnReset.addEventListener("click", (e) => {
      e.stopPropagation();
      openResetCommitModal(c);
    });
    actions.appendChild(btnReset);
    top.appendChild(actions);

    const sub = document.createElement("div");
    sub.className = "commit-sub";
    const hashSpan = document.createElement("span");
    hashSpan.className = "commit-hash";
    hashSpan.textContent = c.short_hash;
    hashSpan.title = `Clique para copiar o hash (${c.hash})`;
    hashSpan.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(c.short_hash);
        showToast(`Hash ${c.short_hash} copiado!`);
      } catch {
        showToast("Não foi possível copiar o hash.", true);
      }
    });
    sub.appendChild(hashSpan);
    sub.appendChild(document.createTextNode(` · ${c.author} · ${c.date}`));

    row.appendChild(top);
    row.appendChild(sub);

    row.addEventListener("click", async () => {
      if (!requireBackend()) return;
      state.selectedCommit = c.hash;
      renderCommitGraph(commits);
      try {
        lastCommitFiles = await invoke("get_commit_files", {
          repoPath: state.repoPath,
          hash: c.hash,
        });
        $("changes-wrapper").hidden = true;
        $("commit-files-wrapper").hidden = false;
        $("commit-files-title").textContent = `Commit ${c.short_hash}`;
        $("changes-panel-title").textContent = `Commit ${c.short_hash}`;
        $("changes-count").textContent = String(lastCommitFiles.length);
        $("commit-full-msg").textContent = c.message;
        $("commit-full-msg").hidden = !c.message;
        if (lastCommitFiles.length > 0) {
          state.selectedFile = {
            path: lastCommitFiles[0].path,
            staged: true,
            status: lastCommitFiles[0].status,
            commitHash: c.hash,
          };
          renderActiveTrees();
          await loadDiff();
        } else {
          renderActiveTrees();
          resetDiffView("Nenhum arquivo alterado neste commit.");
        }
      } catch (err) {
        showToast(String(err), true);
      }
    });

    canvas.appendChild(row);
  });

  container.appendChild(canvas);
}

function parseDiff(raw) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const parsed = [];
  let oldN = 0;
  let newN = 0;
  let adds = 0;
  let dels = 0;

  for (const line of lines) {
    if (
      line.startsWith("diff ") ||
      line.startsWith("index ") ||
      line.startsWith("---") ||
      line.startsWith("+++") ||
      line.startsWith("new file mode") ||
      line.startsWith("deleted file mode")
    ) {
      continue;
    }

    if (line.startsWith("@@")) {
      const m = line.match(/@@ -(\d+)(?:,\d+)? \+(\d+)/);
      if (m) {
        oldN = Number(m[1]);
        newN = Number(m[2]);
      }
      parsed.push({ type: "hunk", text: line });
    } else if (line.startsWith("+")) {
      adds++;
      parsed.push({ type: "add", oldNum: "", newNum: newN++, text: line.slice(1) });
    } else if (line.startsWith("-")) {
      dels++;
      parsed.push({ type: "del", oldNum: oldN++, newNum: "", text: line.slice(1) });
    } else if (line.startsWith("\\")) {
      parsed.push({ type: "hunk", text: line });
    } else if (line.length > 0) {
      const text = line.startsWith(" ") ? line.slice(1) : line;
      parsed.push({ type: "ctx", oldNum: oldN++, newNum: newN++, text });
    }
  }

  return { parsed, adds, dels };
}

function buildSplitRows(parsed) {
  const rows = [];
  let i = 0;
  while (i < parsed.length) {
    const cur = parsed[i];
    if (cur.type === "hunk" || cur.type === "ctx") {
      rows.push({ left: cur, right: cur });
      i++;
      continue;
    }

    const delBlock = [];
    while (i < parsed.length && parsed[i].type === "del") {
      delBlock.push(parsed[i++]);
    }
    const addBlock = [];
    while (i < parsed.length && parsed[i].type === "add") {
      addBlock.push(parsed[i++]);
    }

    const maxLen = Math.max(delBlock.length, addBlock.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({
        left: delBlock[k] || null,
        right: addBlock[k] || null,
      });
    }
  }
  return rows;
}

function resetDiffView(message) {
  $("diff-file-title").textContent = "Selecione um arquivo para ver o diff";
  $("diff-status-badge").hidden = true;
  $("btn-open-file").disabled = true;
  $("stat-add").textContent = "+0";
  $("stat-del").textContent = "-0";
  const view = $("diff-view");
  view.innerHTML = "";
  const empty = document.createElement("div");
  empty.className = "diff-empty";
  empty.textContent = message;
  view.appendChild(empty);
}

function renderDiff(raw) {
  const view = $("diff-view");
  if (!raw || !raw.trim()) {
    $("stat-add").textContent = "+0";
    $("stat-del").textContent = "-0";
    view.innerHTML = "";
    const empty = document.createElement("div");
    empty.className = "diff-empty";
    empty.textContent = "Sem alterações para exibir.";
    view.appendChild(empty);
    return;
  }

  const { parsed, adds, dels } = parseDiff(raw);
  $("stat-add").textContent = `+${adds}`;
  $("stat-del").textContent = `-${dels}`;

  if (state.diffMode === "inline") {
    let html =
      '<table class="diff-table"><colgroup><col class="diff-col-num" /><col class="diff-col-num" /><col class="diff-col-sign" /><col /></colgroup>';
    for (const item of parsed) {
      if (item.type === "hunk") {
        html += `<tr class="diff-line diff-hunk"><td colspan="4">${escapeHtml(item.text)}</td></tr>`;
      } else if (item.type === "add") {
        html += `<tr class="diff-line diff-add"><td class="diff-num"></td><td class="diff-num">${item.newNum}</td><td class="diff-sign">+</td><td class="diff-code">${escapeHtml(item.text)}</td></tr>`;
      } else if (item.type === "del") {
        html += `<tr class="diff-line diff-del"><td class="diff-num">${item.oldNum}</td><td class="diff-num"></td><td class="diff-sign">-</td><td class="diff-code">${escapeHtml(item.text)}</td></tr>`;
      } else {
        html += `<tr class="diff-line"><td class="diff-num">${item.oldNum}</td><td class="diff-num">${item.newNum}</td><td class="diff-sign"> </td><td class="diff-code">${escapeHtml(item.text)}</td></tr>`;
      }
    }
    html += "</table>";
    view.innerHTML = html;
    return;
  }

  const splitRows = buildSplitRows(parsed);
  let html =
    '<table class="diff-table diff-split-table"><colgroup><col class="diff-col-num" /><col /><col class="diff-col-num" /><col /></colgroup>';
  for (const pair of splitRows) {
    if (pair.left && pair.left.type === "hunk") {
      html += `<tr class="diff-line diff-hunk"><td colspan="4">${escapeHtml(pair.left.text)}</td></tr>`;
      continue;
    }

    const leftCls = pair.left ? (pair.left.type === "del" ? "diff-del" : "") : "diff-cell-empty";
    const rightCls = pair.right ? (pair.right.type === "add" ? "diff-add" : "") : "diff-cell-empty";
    const leftNum = pair.left ? pair.left.oldNum : "";
    const rightNum = pair.right ? pair.right.newNum : "";
    const leftText = pair.left ? escapeHtml(pair.left.text) : "&nbsp;";
    const rightText = pair.right ? escapeHtml(pair.right.text) : "&nbsp;";

    html += `<tr class="diff-line">`;
    html += `<td class="diff-num ${leftCls}">${leftNum}</td>`;
    html += `<td class="diff-code diff-split-sep ${leftCls}">${leftText}</td>`;
    html += `<td class="diff-num ${rightCls}">${rightNum}</td>`;
    html += `<td class="diff-code ${rightCls}">${rightText}</td>`;
    html += `</tr>`;
  }
  html += "</table>";
  view.innerHTML = html;
}

async function loadDiff() {
  if (!state.selectedFile || !requireBackend()) return;
  $("diff-file-title").textContent = state.selectedFile.path;
  $("btn-open-file").disabled = state.selectedFile.status === "D";

  const badge = $("diff-status-badge");
  if (state.selectedFile.status) {
    badge.textContent = STATUS_LABELS[state.selectedFile.status] || state.selectedFile.status;
    badge.className = `status-pill status-${state.selectedFile.status}`;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }

  if (!state.selectedFile.status && !state.selectedFile.commitHash) {
    state.lastDiffRaw = "";
    $("stat-add").textContent = "+0";
    $("stat-del").textContent = "-0";
    const view = $("diff-view");
    view.innerHTML = "";
    const empty = document.createElement("div");
    empty.className = "diff-empty";
    empty.textContent = "Arquivo sem alterações pendentes. Use 'Abrir arquivo' ou dê 2 cliques para abrir.";
    view.appendChild(empty);
    return;
  }

  try {
    const raw = await invoke("get_diff", {
      repoPath: state.repoPath,
      filePath: state.selectedFile.path,
      staged: state.selectedFile.staged,
      commitHash: state.selectedFile.commitHash || null,
    });
    state.lastDiffRaw = raw;
    renderDiff(raw);
  } catch (err) {
    showToast(String(err), true);
  }
}

async function startWatchingRepo(repoPath) {
  if (!invoke || !repoPath) return;
  try {
    await invoke("watch_repo", { repoPath });
    state.watcherActive = true;
  } catch (err) {
    state.watcherActive = false;
    showToast(`Observador automático indisponível: ${err}`, true);
  }
}

async function refreshAll(opts = {}) {
  if (!state.repoPath || !requireBackend()) return;
  if (state.isRefreshing) {
    state.pendingRefresh = true;
    return;
  }

  state.isRefreshing = true;
  state.lastRefreshAt = Date.now();
  try {
    const info = await invoke("get_repo_info", { repoPath: state.repoPath });
    $("repo-name").textContent = state.repoPath.split("/").filter(Boolean).pop() || state.repoPath;
    $("branch-badge").textContent = info.branch;
    $("branch-badge").hidden = false;
    $("behind-count").textContent = info.behind > 0 ? `(${info.behind})` : "";
    $("ahead-count").textContent = info.ahead > 0 ? `(${info.ahead})` : "";

    const watchSuffix = state.watcherActive ? " · ao vivo" : "";
    if (!info.has_remote) {
      $("sync-status").textContent = `Sem branch remota rastreada${watchSuffix}`;
    } else if (info.ahead > 0 || info.behind > 0) {
      $("sync-status").textContent = `${info.ahead} para enviar · ${info.behind} para baixar${watchSuffix}`;
    } else {
      $("sync-status").textContent = `Sincronizado com o remoto${watchSuffix}`;
    }

    const tree = await invoke("get_repo_tree", { repoPath: state.repoPath });
    lastTreeEntries = tree;
    lastChanges = mergeStatusEntries(tree.filter((f) => Boolean(f.status)));
    state.changedCount = lastChanges.length;

    $("changes-count").textContent = String(
      state.selectedCommit ? lastCommitFiles.length : lastChanges.length
    );
    $("files-count").textContent = String(lastTreeEntries.length);
    $("changes-indicator").textContent =
      lastChanges.length === 0
        ? "Tudo limpo"
        : lastChanges.length === 1
          ? "1 arquivo vai no commit"
          : `${lastChanges.length} arquivos vão no commit`;
    renderActiveTrees();

    const [commits, reflog] = await Promise.all([
      invoke("get_commits", { repoPath: state.repoPath, limit: 120 }),
      invoke("get_reflog", { repoPath: state.repoPath, limit: 60 }),
    ]);
    state.commits = commits;
    state.reflog = reflog;
    renderHistoryView();

    if (state.selectedFile && !state.selectedFile.commitHash) {
      const match = lastTreeEntries.find((f) => f.path === state.selectedFile.path);
      if (!match) {
        state.selectedFile = null;
        state.lastDiffRaw = "";
        resetDiffView("Selecione um arquivo para ver o diff.");
      } else if (opts.reloadDiff) {
        const statusChanged = state.selectedFile.status !== match.status;
        state.selectedFile.status = match.status;
        state.selectedFile.staged = match.staged;
        if (!match.status) {
          if (statusChanged) await loadDiff();
        } else {
          const raw = await invoke("get_diff", {
            repoPath: state.repoPath,
            filePath: state.selectedFile.path,
            staged: state.selectedFile.staged,
            commitHash: null,
          });
          if (raw !== state.lastDiffRaw || statusChanged) {
            state.lastDiffRaw = raw;
            const badge = $("diff-status-badge");
            badge.textContent = STATUS_LABELS[match.status] || match.status;
            badge.className = `status-pill status-${match.status}`;
            badge.hidden = false;
            $("btn-open-file").disabled = match.status === "D";
            renderDiff(raw);
          }
        }
      }
    }
  } catch (err) {
    if (!opts.silent) {
      showToast(String(err), true);
    }
  } finally {
    state.isRefreshing = false;
    if (state.pendingRefresh) {
      state.pendingRefresh = false;
      refreshAll({ silent: true, reloadDiff: true });
    }
  }
}

async function withBusyButton(btn, fn) {
  btn.disabled = true;
  try {
    await fn();
  } finally {
    btn.disabled = false;
  }
}

async function doCommit() {
  if (!state.repoPath) {
    showToast("Abra um repositório primeiro.", true);
    return;
  }
  const msg = $("commit-msg").value.trim();
  if (!msg) {
    showToast("Escreva uma mensagem de commit.", true);
    $("commit-msg").focus();
    return;
  }
  if (state.changedCount === 0) {
    showToast("Nenhuma alteração para commitar.", true);
    return;
  }
  if (!requireBackend()) return;

  await withBusyButton($("btn-commit"), async () => {
    try {
      await invoke("commit_changes", { repoPath: state.repoPath, message: msg });
      $("commit-msg").value = "";
      showToast("Commit criado com sucesso.");
      await refreshAll();
    } catch (err) {
      showToast(String(err), true);
    }
  });
}

function setupResizer(resizerId, storageKey, minW, maxRatio) {
  const resizer = $(resizerId);
  const workspace = $("workspace");

  resizer.addEventListener("mousedown", (e) => {
    const pane = resizer.previousElementSibling;
    if (!pane || !pane.classList.contains("panel")) return;
    e.preventDefault();
    resizer.classList.add("active");
    const startX = e.clientX;
    const startW = pane.getBoundingClientRect().width;
    const maxW = Math.max(minW, workspace.getBoundingClientRect().width * maxRatio);

    function onMove(ev) {
      const next = Math.round(Math.max(minW, Math.min(maxW, startW + (ev.clientX - startX))));
      pane.style.flex = "0 0 auto";
      pane.style.width = `${next}px`;
    }

    function onUp() {
      resizer.classList.remove("active");
      const widthKey = `simplegit_width_${pane.id}`;
      localStorage.setItem(widthKey, String(Math.round(pane.getBoundingClientRect().width)));
      if (storageKey) {
        localStorage.setItem(storageKey, String(Math.round(pane.getBoundingClientRect().width)));
      }
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });
}

const DEFAULT_PANE_ORDER = ["pane-files", "pane-changes", "pane-history", "pane-diff"];

function applyPaneOrder(order) {
  const workspace = $("workspace");
  const resizers = [$("resizer-1"), $("resizer-2"), $("resizer-3")];
  const valid = Array.isArray(order) &&
    order.length === DEFAULT_PANE_ORDER.length &&
    DEFAULT_PANE_ORDER.every((id) => order.includes(id))
    ? order
    : DEFAULT_PANE_ORDER;

  const panes = valid.map((paneId) => $(paneId)).filter(Boolean);
  if (panes.length !== DEFAULT_PANE_ORDER.length) return;

  panes.forEach((pane, idx) => {
    const savedW = Number(localStorage.getItem(`simplegit_width_${pane.id}`));
    if (idx === panes.length - 1) {
      pane.style.flex = "1 1 0%";
      pane.style.width = "";
    } else if (savedW >= 170) {
      pane.style.flex = "0 0 auto";
      pane.style.width = `${savedW}px`;
    } else {
      pane.style.flex = "0 0 auto";
      pane.style.width = "";
    }
    workspace.appendChild(pane);
    if (idx < resizers.length && resizers[idx]) {
      workspace.appendChild(resizers[idx]);
    }
  });

  localStorage.setItem("simplegit_pane_order", JSON.stringify(valid));
}

function setupColumnReorder() {
  let draggedPaneId = null;

  DEFAULT_PANE_ORDER.forEach((paneId) => {
    const pane = $(paneId);
    const title = pane.querySelector(".panel-title");
    if (!title) return;

    title.setAttribute("draggable", "true");

    title.addEventListener("dragstart", (e) => {
      if (e.target.closest("button")) {
        e.preventDefault();
        return;
      }
      draggedPaneId = paneId;
      pane.classList.add("dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", paneId);
      }
    });

    title.addEventListener("dragend", () => {
      pane.classList.remove("dragging");
      DEFAULT_PANE_ORDER.forEach((id) => $(id).classList.remove("drag-over"));
      draggedPaneId = null;
    });

    pane.addEventListener("dragover", (e) => {
      if (!draggedPaneId || draggedPaneId === paneId) return;
      e.preventDefault();
      pane.classList.add("drag-over");
    });

    pane.addEventListener("dragleave", () => {
      pane.classList.remove("drag-over");
    });

    pane.addEventListener("drop", (e) => {
      e.preventDefault();
      pane.classList.remove("drag-over");
      if (!draggedPaneId || draggedPaneId === paneId) return;

      const currentOrder = DEFAULT_PANE_ORDER.map((id) => id);
      const domOrder = [...$("workspace").querySelectorAll(".panel")].map((el) => el.id);
      const order = domOrder.length === 4 ? domOrder : currentOrder;

      const fromIdx = order.indexOf(draggedPaneId);
      const toIdx = order.indexOf(paneId);
      if (fromIdx === -1 || toIdx === -1) return;

      order.splice(fromIdx, 1);
      order.splice(toIdx, 0, draggedPaneId);
      applyPaneOrder(order);
    });
  });
}

// Eventos
$("btn-theme").addEventListener("click", () => {
  const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  applyTheme(current === "dark" ? "light" : "dark");
});

$("btn-open-repo").addEventListener("click", async () => {
  if (!openDialog) {
    showToast("Seletor de pasta indisponível.", true);
    return;
  }
  const dir = await openDialog({ directory: true, multiple: false });
  if (dir) {
    state.repoPath = dir;
    state.selectedCommit = null;
    state.selectedFile = null;
    state.lastDiffRaw = "";
    lastCommitFiles = [];
    $("changes-wrapper").hidden = false;
    $("commit-files-wrapper").hidden = true;
    $("changes-panel-title").textContent = "Alterações";
    localStorage.setItem("simplegit_last_repo", dir);
    resetDiffView("Selecione um arquivo para ver o diff.");
    await startWatchingRepo(dir);
    await refreshAll({ reloadDiff: true });
  }
});

$("btn-refresh").addEventListener("click", () => refreshAll({ reloadDiff: true }));

$("btn-back-changes").addEventListener("click", () => {
  state.selectedCommit = null;
  state.selectedFile = null;
  lastCommitFiles = [];
  $("changes-wrapper").hidden = false;
  $("commit-files-wrapper").hidden = true;
  $("commit-full-msg").hidden = true;
  $("commit-full-msg").textContent = "";
  $("changes-panel-title").textContent = "Alterações";
  $("changes-count").textContent = String(lastChanges.length);
  resetDiffView("Selecione um arquivo para ver o diff.");
  renderCommitGraph(state.commits);
  renderActiveTrees();
});

$("btn-commit").addEventListener("click", doCommit);
$("commit-msg").addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key === "Enter") {
    e.preventDefault();
    doCommit();
  }
});

$("btn-pull").addEventListener("click", async () => {
  if (!state.repoPath || !requireBackend()) return;
  await withBusyButton($("btn-pull"), async () => {
    try {
      const out = await invoke("git_pull", { repoPath: state.repoPath });
      showToast(out.trim() || "Pull concluído.");
      await refreshAll();
    } catch (err) {
      showToast(String(err), true);
    }
  });
});

$("btn-push").addEventListener("click", async () => {
  if (!state.repoPath || !requireBackend()) return;
  await withBusyButton($("btn-push"), async () => {
    try {
      const out = await invoke("git_push", { repoPath: state.repoPath });
      showToast(out);
    } catch (err) {
      showToast(String(err), true);
    }
    // Atualiza mesmo com erro: o push pode ter passado e só a tag falhado
    await refreshAll();
  });
});

$("btn-terminal").addEventListener("click", async () => {
  if (!state.repoPath) {
    showToast("Abra um repositório primeiro.", true);
    return;
  }
  if (!requireBackend()) return;
  try {
    const res = await invoke("open_system_terminal", { repoPath: state.repoPath });
    showToast(res);
  } catch (err) {
    showToast(String(err), true);
  }
});

$("btn-open-file").addEventListener("click", () => {
  openFileInSystem(state.selectedFile);
});

$("btn-history-log").addEventListener("click", () => {
  state.historyMode = "log";
  $("btn-history-log").classList.add("active");
  $("btn-history-reflog").classList.remove("active");
  renderHistoryView();
});

$("btn-history-reflog").addEventListener("click", () => {
  state.historyMode = "reflog";
  $("btn-history-reflog").classList.add("active");
  $("btn-history-log").classList.remove("active");
  renderHistoryView();
});

$("btn-diff-inline").addEventListener("click", () => {
  state.diffMode = "inline";
  $("btn-diff-inline").classList.add("active");
  $("btn-diff-split").classList.remove("active");
  renderDiff(state.lastDiffRaw);
});

$("btn-diff-split").addEventListener("click", () => {
  state.diffMode = "split";
  $("btn-diff-split").classList.add("active");
  $("btn-diff-inline").classList.remove("active");
  renderDiff(state.lastDiffRaw);
});

$("btn-confirm-cancel").addEventListener("click", closeDiscardModal);
$("btn-confirm-ok").addEventListener("click", async () => {
  const file = state.pendingDiscard;
  const commit = state.pendingResetCommit;
  closeDiscardModal();
  if (file) {
    const ok = await runAction("discard_file", {
      repoPath: state.repoPath,
      filePath: file.path,
      status: file.status,
    });
    if (ok) showToast(`Alterações descartadas em ${file.path}`);
    return;
  }
  if (commit) {
    const ok = await runAction("reset_to_commit", {
      repoPath: state.repoPath,
      hash: commit.hash,
    });
    if (ok) {
      state.selectedCommit = null;
      state.selectedFile = null;
      lastCommitFiles = [];
      $("changes-wrapper").hidden = false;
      $("commit-files-wrapper").hidden = true;
      $("changes-panel-title").textContent = "Alterações";
      resetDiffView("Selecione um arquivo para ver o diff.");
      showToast(`Revertido para ${commit.short_hash}`);
    }
  }
});

$("confirm-modal").addEventListener("click", (e) => {
  if (e.target === $("confirm-modal")) closeDiscardModal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("confirm-modal").hidden) {
    closeDiscardModal();
  }
});

document.querySelectorAll(".section-header[data-toggle]").forEach((hdr) => {
  hdr.addEventListener("click", () => {
    const targetId = hdr.getAttribute("data-toggle");
    const target = $(targetId);
    target.hidden = !target.hidden;
    hdr.querySelector(".caret").textContent = target.hidden ? "▸" : "▾";
    if (targetId === "changes-list") {
      $("changes-summary").hidden = target.hidden || !lastChanges.length;
    }
  });
});

let mergeQueue = [];
let mergeRunning = false;
let mergeRequest = 0;

function showMergeReport(message, lines) {
  $("merge-body").textContent = message;
  $("merge-review").textContent = lines.join("\n");
  $("merge-review").hidden = !lines.length;
}

function describeReview(branch, review) {
  if (review.conflict) {
    return [`✗ ${branch}: conflito em ${review.conflict_files.join(", ")}`];
  }
  const where = review.local && review.remote
    ? "computador e GitHub"
    : review.remote ? "GitHub" : "computador";
  if (!review.files.length) return [`• ${branch} (${where}): não falta nada`];
  return [
    `• ${branch} (${where}): falta acrescentar`,
    ...review.commits.map((c) => `    ${c}`),
    ...review.files.map((f) => `    ${f}`),
  ];
}

async function openMergeModal() {
  if (!state.repoPath) {
    showToast("Abra um repositório primeiro.", true);
    return;
  }
  if (!requireBackend()) return;
  await withBusyButton($("btn-merge"), async () => {
    const request = ++mergeRequest;
    const repoPath = state.repoPath;
    try {
      const branches = await invoke("get_merge_branches", { repoPath });
      if (!branches.length) {
        showToast("Só existe a main. Nada a fazer.");
        await refreshAll();
        return;
      }
      mergeQueue = [];
      $("btn-merge-ok").hidden = false;
      $("btn-merge-ok").disabled = true;
      $("btn-merge-cancel").textContent = "Cancelar";
      showMergeReport("Revisando…", []);
      $("merge-modal").hidden = false;
      $("btn-merge-cancel").focus();

      const lines = [];
      for (const branch of branches) {
        try {
          const review = await invoke("review_branch", { repoPath, branch });
          lines.push(...describeReview(branch, review));
          mergeQueue.push({ repoPath, branch, tip: review.tip });
        } catch (err) {
          lines.push(`✗ ${branch}: ${err}`);
        }
        if (request !== mergeRequest) return;
      }
      showMergeReport(
        `${branches.length} branch(es) além da main. As que entrarem sem erro serão apagadas.`,
        lines
      );
      $("btn-merge-ok").disabled = !mergeQueue.length;
    } catch (err) {
      showToast(String(err), true);
    }
  });
}

async function mergeAllBranches() {
  if (mergeRunning || !mergeQueue.length) return;
  mergeRunning = true;
  const queue = mergeQueue;
  mergeQueue = [];
  $("btn-merge-ok").disabled = true;
  $("btn-merge-cancel").disabled = true;

  const done = [];
  const failed = [];
  for (const args of queue) {
    showMergeReport(`Mergeando ${args.branch}…`, [...done, ...failed]);
    try {
      done.push(`✓ ${await invoke("finish_branch", args)}`);
    } catch (err) {
      failed.push(`✗ ${args.branch}: ${err}`);
    }
  }

  await refreshAll({ reloadDiff: true });
  // Confere o que de fato sobrou, inclusive branches que nem entraram na fila
  let left = null;
  try {
    left = await invoke("get_merge_branches", { repoPath: queue[0].repoPath });
  } catch (err) {
    failed.push(`✗ ${err}`);
  }
  const message = left && !left.length
    ? "Tudo certo: sobrou somente a main. Faça o Push."
    : left
      ? `Sobraram com erro: ${left.join(", ")}`
      : "Não foi possível conferir o que sobrou.";
  showMergeReport(message, [...failed, ...done]);
  $("btn-merge-ok").hidden = true;
  $("btn-merge-cancel").disabled = false;
  $("btn-merge-cancel").textContent = "Fechar";
  mergeRunning = false;
}

function closeMergeModal() {
  if (mergeRunning) return;
  mergeRequest++;
  $("merge-modal").hidden = true;
}

$("btn-merge").addEventListener("click", openMergeModal);
$("btn-merge-ok").addEventListener("click", mergeAllBranches);
$("btn-merge-cancel").addEventListener("click", closeMergeModal);
$("merge-modal").addEventListener("click", (e) => {
  if (e.target === $("merge-modal")) closeMergeModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeMergeModal();
});

// Auto-refresh ao focar janela e quando o watcher Rust detectar mudança
window.addEventListener("focus", () => {
  if (!state.repoPath) return;
  if (Date.now() - state.lastRefreshAt < 800) return;
  refreshAll({ silent: true, reloadDiff: true });
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.repoPath) {
    if (Date.now() - state.lastRefreshAt < 800) return;
    refreshAll({ silent: true, reloadDiff: true });
  }
});

if (listenEvent) {
  listenEvent("repo-changed", (event) => {
    if (!state.repoPath || event.payload !== state.repoPath) return;
    refreshAll({ silent: true, reloadDiff: true });
  }).catch(() => {});
}

// Inicialização
applyTheme(localStorage.getItem("simplegit_theme") || "dark");
try {
  const savedOrder = JSON.parse(localStorage.getItem("simplegit_pane_order") || "null");
  applyPaneOrder(savedOrder);
} catch {
  applyPaneOrder(DEFAULT_PANE_ORDER);
}
setupColumnReorder();
setupResizer("resizer-1", "simplegit_pane_files", 170, 0.38);
setupResizer("resizer-2", "simplegit_pane_changes", 200, 0.38);
setupResizer("resizer-3", "simplegit_pane_history", 210, 0.42);
resetDiffView("Selecione um arquivo para ver o diff.");
async function checkAppUpdate() {
  if (!checkUpdate) return;
  try {
    const update = await checkUpdate();
    if (!update || !update.available) return;
    showToast(`Nova versão ${update.version} disponível! Baixando atualização...`);
    await update.downloadAndInstall();
    showToast(`Versão ${update.version} instalada! Reinicie o SimpleGit.`);
  } catch {
    // Silencioso se estiver offline ou sem release assinada ainda
  }
}

if (state.repoPath && invoke) {
  startWatchingRepo(state.repoPath).finally(() => {
    refreshAll({ reloadDiff: true });
  });
}
checkAppUpdate();
