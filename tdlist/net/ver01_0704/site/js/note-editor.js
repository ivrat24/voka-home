import { escapeHtml } from "./layout.js";
import {
  defaultNoteContent,
  parseFrontmatter,
  titleFromSlug,
} from "./markdown.js";
import {
  connectNotesDirectory,
  connectSiteDirectory,
  createNoteFile,
  createNoteFolder,
  deleteNoteFile,
  deleteNoteFolder,
  deleteSiteNotePage,
  detectNotesStorage,
  fetchNotesTree,
  getNotesStorageMode,
  hasSiteDirectory,
  moveNoteFile,
  readNoteFile,
  renameNoteFile,
  renameNoteFolder,
  rebuildNotesIndex,
  saveNoteFile,
  storageModeLabel,
} from "./notes-api.js";
import { canEditNotes, isFileProtocol } from "./runtime.js";
import { publishSavedNote } from "./note-publish.js";
import { renderOptimizedNoteHtml } from "./note-layout.js";
import { fetchNoteManifest } from "./course-notes.js";

/** @type {object} */
let state = {
  open: false,
  tree: { folders: [], files: [] },
  currentPath: null,
  content: "",
  dirty: false,
  saving: false,
  savedContent: "",
  mode: "split",
  loading: false,
  status: "",
};

let rootEl = null;
let sourceEl = null;
let previewEl = null;
let statusEl = null;
let listeners;
let previewTimer;
const narrowScreen = window.matchMedia("(max-width: 900px)");
/** @type {Map<string, string>} */
let courseTitles = new Map();

function displayTitleFromContent(content, path) {
  const { meta } = parseFrontmatter(content || "");
  if (meta.title) return String(meta.title).trim();
  const slug = path.replace(/\.md$/i, "");
  return titleFromSlug(slug);
}

function getFileDisplayTitle(file) {
  if (state.currentPath === file.path && state.content) {
    return displayTitleFromContent(state.content, file.path);
  }
  return file.title || titleFromSlug(file.slug || file.path.replace(/\.md$/i, ""));
}

function syncCurrentTreeFileTitle(title) {
  if (!state.currentPath || !rootEl) return;
  const file = state.tree.files?.find((item) => item.path === state.currentPath);
  if (file?.title === title) return;
  if (file) file.title = title;
  rootEl.querySelectorAll("button.note-editor-tree-file[data-note-path]").forEach((btn) => {
    if (btn.getAttribute("data-note-path") === state.currentPath) {
      btn.textContent = title;
      btn.title = title;
    }
  });
}

function applyManifestTitlesToTree(tree, manifest) {
  if (!manifest) return;
  const titleBySlug = new Map(
    (Array.isArray(manifest.notes) ? manifest.notes : [])
      .filter((note) => note?.slug && note?.title)
      .map((note) => [note.slug, String(note.title)]),
  );
  tree.files = tree.files.map((file) => ({
    ...file,
    title: titleBySlug.get(file.slug) || file.title,
  }));
  courseTitles = new Map(
    (Array.isArray(manifest.courses) ? manifest.courses : [])
      .filter((course) => course?.slug && course?.title)
      .map((course) => [course.slug, String(course.title)]),
  );
}

async function afterTreeMutation(message) {
  await refreshTree();
  setStatus(message);
}

export async function initNoteEditor(options = {}) {
  if (!canEditNotes()) return;
  const nextRoot = document.getElementById(options.rootId || "note-editor-root");
  if (!nextRoot) return;

  // SPA 换页会替换 <main>，旧按钮监听失效；仅当仍是同一 DOM 节点时跳过重建
  if (rootEl === nextRoot && nextRoot.dataset.vokaEditor === "1") {
    const editSlug = getEditSlugFromLocation();
    if (editSlug) {
      setEditorOpen(true);
      scrollEditorSectionIntoView();
      await openNoteFromSlug(editSlug);
    }
    return;
  }

  listeners?.abort();
  listeners = new AbortController();
  clearTimeout(previewTimer);
  rootEl = nextRoot;
  rootEl.dataset.vokaEditor = "1";
  state.open = false;
  // Keep an unsaved draft in memory when SPA navigation replaces the course page.
  if (!state.dirty && !state.saving) {
    state.currentPath = null;
    state.content = state.savedContent = "";
    state.mode = narrowScreen.matches ? "edit" : "split";
  }

  rootEl.innerHTML = `
    <div class="note-editor-offline-banner" id="note-editor-offline-banner" hidden>
      <p>
        <strong>双击打开模式：</strong>
        请先连接 <code>site/note_content</code> 文件夹（首次需浏览器授权），即可新建、编辑并保存笔记。
      </p>
      <button type="button" class="btn btn-primary btn-sm" id="note-editor-connect-fs-banner">连接 note_content 文件夹</button>
    </div>
    <div class="note-editor-shell">
      <aside class="note-editor-sidebar" id="note-editor-sidebar" aria-label="笔记文件树">
        <div class="note-editor-sidebar-head">
          <span class="note-editor-sidebar-title">笔记库</span>
          <div class="note-editor-sidebar-actions">
            <button type="button" class="editor-tool" id="note-editor-new-folder" title="新建文件夹">＋ 文件夹</button>
            <button type="button" class="editor-tool" id="note-editor-new-file" title="新建文档">＋ 笔记</button>
          </div>
        </div>
        <div class="note-editor-tree" id="note-editor-tree"></div>
        <div class="note-editor-storage">
          <p class="note-editor-storage-label" id="note-editor-storage-label">检测存储…</p>
          <button type="button" class="btn btn-ghost btn-sm" id="note-editor-connect-fs" hidden>连接 note_content 文件夹</button>
          <button type="button" class="btn btn-ghost btn-sm" id="note-editor-connect-site" hidden>连接 site 文件夹（生成网页）</button>
        </div>
      </aside>
      <div class="note-editor-main">
        <header class="note-editor-toolbar">
          <div class="note-editor-toolbar-left">
            <button type="button" class="editor-tool editor-library-toggle" id="note-editor-library" aria-controls="note-editor-sidebar" aria-expanded="true" title="收起笔记库">
              <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2" y="3" width="16" height="14" rx="2"/><path d="M8 3v14"/></svg>
            </button>
            <span class="note-editor-doc-path" id="note-editor-doc-path">未打开笔记</span>
            <span class="note-editor-dirty" id="note-editor-dirty" role="status"></span>
          </div>
          <div class="note-editor-toolbar-actions">
            <div class="editor-modes" role="group" aria-label="视图">
              <button type="button" class="editor-tool" data-mode="edit">编辑</button>
              <button type="button" class="editor-tool" data-mode="split">分屏</button>
              <button type="button" class="editor-tool" data-mode="preview" id="note-editor-toggle-preview">预览</button>
            </div>
            <div class="note-editor-dropdown" data-dropdown="file">
              <button type="button" class="editor-tool note-editor-dropdown-toggle" aria-expanded="false" aria-label="文档操作" title="文档操作">•••</button>
              <div class="note-editor-dropdown-panel" hidden>
                <button type="button" id="note-editor-rename">重命名</button>
                <button type="button" id="note-editor-move">移动到文件夹</button>
                <button type="button" id="note-editor-delete">删除笔记</button>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="note-editor-save" title="保存 (Ctrl / ⌘ + S)">保存</button>
          </div>
        </header>
        <div class="note-editor-md-tools" role="group" aria-label="Markdown 格式">
            <div class="note-editor-dropdown" data-dropdown="heading">
              <button type="button" class="editor-tool note-editor-dropdown-toggle" aria-expanded="false">标题 ▾</button>
              <div class="note-editor-dropdown-panel" hidden>
                <button type="button" data-heading="0">正文</button>
                ${[1, 2, 3, 4, 5, 6].map((level) => `<button type="button" data-heading="${level}">标题 ${level} <span class="muted">${"#".repeat(level)}</span></button>`).join("")}
              </div>
            </div>
            ${formatButton("bold", "<strong>B</strong>", "加粗", "B")}
            ${formatButton("italic", "<em>I</em>", "斜体", "I")}
            ${formatButton("inline-code", "&lt;/&gt;", "行内代码", "`")}
            ${formatButton("link", "链接", "插入链接", "K")}
            ${formatButton("list", "• 列表", "无序列表", "Shift + 8")}
            ${formatButton("ordered", "1. 编号", "有序列表", "Shift + 7")}
            ${formatButton("quote", "引用", "引用段落")}
            ${formatButton("code", "代码块", "插入代码块")}
            ${formatButton("math", "∑ 公式", "插入公式块")}
            ${formatButton("table", "表格", "插入表格")}
        </div>
        <div class="note-editor-panes">
          <div class="note-editor-source-wrap">
            <div class="note-editor-preview-label">Markdown</div>
            <textarea class="note-editor-source" id="note-editor-source" aria-label="Markdown 源码" spellcheck="false" placeholder="在此撰写 Markdown…"></textarea>
          </div>
          <div class="note-editor-preview-wrap" tabindex="0" role="region" aria-label="笔记预览">
            <div class="note-editor-preview-label">实时预览</div>
            <div class="note-editor-preview content-body" id="note-editor-preview"></div>
          </div>
        </div>
        <div class="note-editor-empty">
          <strong>打开一篇笔记</strong>
          <p>从笔记库中选择，或新建一篇 Markdown 笔记。</p>
          <button type="button" class="btn btn-ghost btn-sm" id="note-editor-create">＋ 新建笔记</button>
        </div>
        <footer class="note-editor-statusbar">
          <span id="note-editor-status" role="status">就绪</span>
          <span id="note-editor-position"></span>
          <span id="note-editor-count" title="正文中的非空白字符，包含 Markdown 标记"></span>
        </footer>
      </div>
    </div>
  `;

  sourceEl = rootEl.querySelector("#note-editor-source");
  previewEl = rootEl.querySelector("#note-editor-preview");
  statusEl = rootEl.querySelector("#note-editor-status");

  sourceEl.value = state.content;
  updateDocPath();
  updateDirtyIndicator();
  setMode(state.mode);
  setLibraryOpen(!state.currentPath || !narrowScreen.matches);
  bindMarkdownToolbar();
  bindEditorEvents();
  if (state.currentPath) {
    setEditorOpen(true);
    if (state.dirty) setStatus("已恢复未保存的修改");
  }
  await refreshStorageInfo();
  await refreshTree();

  if (rootEl !== nextRoot) return;
  const editSlug = getEditSlugFromLocation();
  if (editSlug) {
    setEditorOpen(true);
    scrollEditorSectionIntoView();
    await openNoteFromSlug(editSlug);
  }
}

function getEditSlugFromLocation() {
  const params = new URLSearchParams(window.location.search);
  const edit = params.get("edit");
  if (edit) return edit.trim();
  if (window.location.hash === "#note-editor") return "";
  return "";
}

function scrollEditorSectionIntoView() {
  const section = document.getElementById("note-editor") || document.querySelector(".note-editor-section");
  section?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function openNoteFromSlug(slug) {
  const path = slug.endsWith(".md") ? slug : `${slug}.md`;
  await openNote(path);
}

function bindEditorEvents() {
  document.getElementById("note-editor-open-btn")?.addEventListener("click", () => {
    setEditorOpen(!state.open);
  }, { signal: listeners.signal });

  rootEl.querySelector("#note-editor-save").addEventListener("click", saveCurrent);
  rootEl.querySelector("#note-editor-library").addEventListener("click", () => {
    setLibraryOpen(rootEl.querySelector("#note-editor-sidebar").hidden);
  });
  rootEl.querySelectorAll("[data-mode]").forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });
  rootEl.querySelector("#note-editor-new-folder").addEventListener("click", promptNewFolder);
  rootEl.querySelector("#note-editor-new-file").addEventListener("click", promptNewFile);
  rootEl.querySelector("#note-editor-create").addEventListener("click", promptNewFile);
  rootEl.querySelector("#note-editor-rename").addEventListener("click", promptRenameCurrent);
  rootEl.querySelector("#note-editor-move").addEventListener("click", promptMoveCurrent);
  rootEl.querySelector("#note-editor-delete").addEventListener("click", promptDeleteCurrent);
  rootEl.querySelector("#note-editor-connect-fs").addEventListener("click", connectFolder);
  rootEl.querySelector("#note-editor-connect-fs-banner").addEventListener("click", connectFolder);
  rootEl.querySelector("#note-editor-connect-site").addEventListener("click", connectSiteFolder);
  narrowScreen.addEventListener("change", () => {
    setLibraryOpen(!narrowScreen.matches || !state.currentPath);
  }, { signal: listeners.signal });

  sourceEl.addEventListener("input", onSourceInput);
  sourceEl.addEventListener("selectionchange", updatePosition);
  sourceEl.addEventListener("keyup", updatePosition);
  sourceEl.addEventListener("click", updatePosition);
  rootEl.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      rootEl.querySelector(".is-open .note-editor-dropdown-toggle")?.focus();
      closeAllDropdowns();
      return;
    }
    if (event.altKey) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === "s" && !event.shiftKey) {
      event.preventDefault();
      void saveCurrent();
      return;
    }
    if (event.target !== sourceEl) return;
    if (mod) {
      const command = event.shiftKey
        ? { Digit7: "ordered", Digit8: "list" }[event.code]
        : { b: "bold", i: "italic", k: "link", "`": "inline-code" }[event.key.toLowerCase()];
      if (command) {
        event.preventDefault();
        applyFormat(command);
      }
      return;
    }
    if (event.key === "Tab") handleListTab(event);
    if (event.key === "Enter" && !event.shiftKey) handleListEnter(event);
  });

  window.addEventListener("beforeunload", (event) => {
    if (state.dirty || state.saving) {
      event.preventDefault();
      event.returnValue = "";
    }
  }, { signal: listeners.signal });
}

function onSourceInput() {
  state.content = sourceEl.value;
  state.dirty = state.content !== state.savedContent;
  updateDirtyIndicator();
  updateDocPath();
  schedulePreview();
  if (!state.saving && state.status !== "Ctrl / ⌘ + S 保存") setStatus("Ctrl / ⌘ + S 保存");
}

function setLibraryOpen(open) {
  const toggle = rootEl.querySelector("#note-editor-library");
  rootEl.querySelector("#note-editor-sidebar").hidden = !open;
  rootEl.querySelector(".note-editor-shell").classList.toggle("library-hidden", !open);
  toggle.setAttribute("aria-expanded", String(open));
  toggle.title = open ? "收起笔记库" : "展开笔记库";
  toggle.setAttribute("aria-label", toggle.title);
}

function setMode(mode) {
  state.mode = mode;
  rootEl.querySelectorAll("button[data-mode]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  });
  const panes = rootEl.querySelector(".note-editor-panes");
  panes.classList.toggle("is-split", mode === "split");
  panes.classList.toggle("is-source-only", mode === "edit");
  rootEl.querySelector(".note-editor-source-wrap").hidden = mode === "preview";
  rootEl.querySelector(".note-editor-md-tools").hidden = mode === "preview" || !state.currentPath;
  rootEl.querySelector("#note-editor-position").hidden = mode === "preview";
  if (mode !== "edit") schedulePreview(true);
  if (state.open && state.currentPath && mode !== "preview") sourceEl.focus({ preventScroll: true });
}

function setEditorOpen(open) {
  state.open = open;
  if (rootEl) rootEl.hidden = !open;
  const openBtn = document.getElementById("note-editor-open-btn");
  openBtn?.setAttribute("aria-expanded", open ? "true" : "false");
  if (openBtn) openBtn.textContent = open ? "收起笔记工作区" : "打开笔记工作区";
  document.querySelector(".note-editor-section")?.classList.toggle("is-workspace-open", open);
  if (open) {
    void refreshOfflineBanner();
    schedulePreview(true);
    if (state.currentPath && state.mode !== "preview") sourceEl.focus({ preventScroll: true });
  } else {
    closeAllDropdowns();
  }
}

async function refreshOfflineBanner() {
  const banner = rootEl.querySelector("#note-editor-offline-banner");
  if (!banner) return;
  const mode = await detectNotesStorage();
  const show = isFileProtocol() && mode === "embedded";
  banner.hidden = !show;
}

async function connectSiteFolder() {
  try {
    const name = await connectSiteDirectory();
    setStatus(`已连接 site 文件夹：${name} · 保存后将自动生成笔记网页`);
    await refreshStorageInfo();
  } catch (error) {
    if (error?.name !== "AbortError") {
      setStatus(error.message, true);
    }
  }
}

async function refreshStorageInfo() {
  const mode = await detectNotesStorage();
  const label = rootEl.querySelector("#note-editor-storage-label");
  const connectBtn = rootEl.querySelector("#note-editor-connect-fs");
  const siteBtn = rootEl.querySelector("#note-editor-connect-site");
  if (label) label.textContent = storageModeLabel(mode);
  if (connectBtn) {
    connectBtn.hidden = mode === "server" || mode === "filesystem";
    if (isFileProtocol() && mode === "embedded") {
      connectBtn.hidden = false;
    }
  }
  if (siteBtn) {
    siteBtn.hidden = mode === "server" || hasSiteDirectory();
  }
  await refreshOfflineBanner();
}

async function connectFolder() {
  try {
    const name = await connectNotesDirectory();
    setStatus(`已连接文件夹：${name} · 现在可以保存笔记`);
    await refreshStorageInfo();
    await refreshTree();
  } catch (error) {
    if (error?.name !== "AbortError") {
      setStatus(error.message, true);
    }
  }
}

async function ensureWritableStorage() {
  const mode = getNotesStorageMode() || (await detectNotesStorage());
  if (mode !== "embedded") return true;
  if (!isFileProtocol()) return false;
  const ok = window.confirm(
    "保存笔记需要先连接 site/note_content 文件夹（浏览器会弹出授权窗口）。\n\n是否现在连接？",
  );
  if (!ok) return false;
  await connectFolder();
  return getNotesStorageMode() === "filesystem";
}

async function refreshTree() {
  try {
    const tree = await fetchNotesTree();
    try {
      const manifest = await fetchNoteManifest();
      applyManifestTitlesToTree(tree, manifest);
    } catch {
      courseTitles = new Map();
    }
    if (state.currentPath && state.content) {
      const file = tree.files.find((item) => item.path === state.currentPath);
      if (file) file.title = displayTitleFromContent(state.content, state.currentPath);
    }
    state.tree = tree;
    renderTree();
  } catch (error) {
    setStatus(error.message, true);
  }
}

function renderTree() {
  const container = rootEl.querySelector("#note-editor-tree");
  if (!container) return;

  const { folders, files } = state.tree;
  if (!folders.length && !files.length) {
    container.innerHTML = `
      <p class="muted note-editor-tree-empty">暂无笔记</p>
      <div class="note-editor-tree-root-drop note-editor-tree-drop" data-drop-folder="">拖到此处移至根目录</div>
    `;
    bindTreeDragDrop(container);
    return;
  }

  const rootFiles = files.filter((f) => !f.path.includes("/"));
  const nestedFiles = files.filter((f) => f.path.includes("/"));

  let html = "";

  for (const folder of folders) {
    const depth = folder.split("/").length - 1;
    html += renderTreeFolder(folder, depth);
    const inFolder = nestedFiles.filter((f) => {
      const parent = f.path.split("/").slice(0, -1).join("/");
      return parent === folder;
    });
    html += inFolder.map((f) => renderTreeFile(f, depth + 1)).join("");
  }

  html += rootFiles.map((f) => renderTreeFile(f, 0)).join("");
  html += `<div class="note-editor-tree-root-drop note-editor-tree-drop" data-drop-folder="">拖到此处移至根目录</div>`;

  container.innerHTML = html;
  container.querySelectorAll("[data-note-path]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void openNote(btn.getAttribute("data-note-path"));
    });
  });
  bindTreeDragDrop(container);
  container.querySelectorAll("[data-rename-file]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      void promptRenameFile(btn.getAttribute("data-rename-file"));
    });
  });
  container.querySelectorAll("[data-rename-folder]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      void promptRenameFolder(btn.getAttribute("data-rename-folder"));
    });
  });
  container.querySelectorAll("[data-move-file]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      void promptMoveFile(btn.getAttribute("data-move-file"));
    });
  });
  container.querySelectorAll("[data-delete-file]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      void deleteFile(btn.getAttribute("data-delete-file"));
    });
  });
  container.querySelectorAll("[data-delete-folder]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      void deleteFolder(btn.getAttribute("data-delete-folder"));
    });
  });
}

function renderTreeFolder(folder, depth) {
  const displayName = courseTitles.get(folder) || folder.split("/").pop();
  return `
    <div class="note-editor-tree-item note-editor-tree-item--folder note-editor-tree-drop" data-drop-folder="${escapeHtml(folder)}" style="--depth:${depth}">
      <span class="note-editor-tree-folder" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span>
      <div class="note-editor-tree-item-actions">
        <button type="button" class="note-editor-tree-action note-editor-tree-action--rename" data-rename-folder="${escapeHtml(folder)}" title="重命名">✎</button>
        <button type="button" class="note-editor-tree-action" data-delete-folder="${escapeHtml(folder)}" title="删除文件夹">×</button>
      </div>
    </div>
  `;
}

function renderTreeFile(file, depth) {
  const active = state.currentPath === file.path ? " is-active" : "";
  return `
    <div class="note-editor-tree-item note-editor-tree-item--file" data-drag-path="${escapeHtml(file.path)}" draggable="true" style="--depth:${depth}">
      <button type="button" class="note-editor-tree-file${active}" data-note-path="${escapeHtml(file.path)}" title="${escapeHtml(getFileDisplayTitle(file))}">
        ${escapeHtml(getFileDisplayTitle(file))}
      </button>
      <div class="note-editor-tree-item-actions">
        <button type="button" class="note-editor-tree-action note-editor-tree-action--rename" data-rename-file="${escapeHtml(file.path)}" title="重命名">✎</button>
        <button type="button" class="note-editor-tree-action" data-move-file="${escapeHtml(file.path)}" title="移动">↦</button>
        <button type="button" class="note-editor-tree-action" data-delete-file="${escapeHtml(file.path)}" title="删除">×</button>
      </div>
    </div>
  `;
}

function bindTreeDragDrop(container) {
  let draggingPath = null;

  container.querySelectorAll("[data-drag-path]").forEach((item) => {
    item.addEventListener("dragstart", (event) => {
      draggingPath = item.getAttribute("data-drag-path");
      event.dataTransfer?.setData("text/plain", draggingPath || "");
      event.dataTransfer.effectAllowed = "move";
      item.classList.add("is-dragging");
    });
    item.addEventListener("dragend", () => {
      item.classList.remove("is-dragging");
      draggingPath = null;
      container.querySelectorAll(".is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
    });
  });

  container.querySelectorAll(".note-editor-tree-drop").forEach((target) => {
    target.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      target.classList.add("is-drop-target");
    });
    target.addEventListener("dragleave", (event) => {
      if (!target.contains(event.relatedTarget)) {
        target.classList.remove("is-drop-target");
      }
    });
    target.addEventListener("drop", (event) => {
      event.preventDefault();
      target.classList.remove("is-drop-target");
      const from = draggingPath;
      const folder = target.getAttribute("data-drop-folder") ?? "";
      if (from) void dragMoveFile(from, folder);
    });
  });
}

async function dragMoveFile(from, toFolder) {
  if (!canMutateFile(from)) return;
  if (!(await ensureWritableStorage())) return;
  const currentFolder = from.includes("/") ? from.split("/").slice(0, -1).join("/") : "";
  if (currentFolder === toFolder) return;
  const fileName = from.split("/").pop();
  const destPath = toFolder ? `${toFolder}/${fileName}` : fileName;
  if (destPath === from) return;
  try {
    const result = await moveNoteFile(from, toFolder);
    if (state.currentPath === from) {
      state.currentPath = result.path;
      updateDocPath();
      updateDirtyIndicator();
    }
    const { content } = await readNoteFile(result.path);
    await publishSavedNote(result.path, content);
    await afterTreeMutation(`已移动至 ${result.path}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function openNote(path) {
  if (state.saving || state.loading) return;
  if (state.currentPath === path) {
    if (narrowScreen.matches) setLibraryOpen(false);
    return;
  }
  if (state.dirty && !window.confirm("当前文档未保存，是否放弃更改？")) return;

  state.loading = true;
  updateDirtyIndicator();
  try {
    const data = await readNoteFile(path);
    if (state.dirty && state.currentPath) {
      const previous = state.tree.files.find((file) => file.path === state.currentPath);
      if (previous) previous.title = displayTitleFromContent(state.savedContent, previous.path);
    }
    state.currentPath = data.path;
    sourceEl.value = data.content;
    state.content = state.savedContent = sourceEl.value;
    state.dirty = false;
    sourceEl.setSelectionRange(0, 0);
    sourceEl.scrollTop = getPreviewScrollEl().scrollTop = 0;
    updateDocPath();
    renderTree();
    if (narrowScreen.matches) setLibraryOpen(false);
    updateDirtyIndicator();
    setMode(state.mode);
    setStatus("Ctrl / ⌘ + S 保存");
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    state.loading = false;
    updateDirtyIndicator();
  }
}

function schedulePreview(immediate = false) {
  clearTimeout(previewTimer);
  if (!state.open || !state.currentPath || state.mode === "edit") return;
  if (immediate) renderPreview();
  else previewTimer = setTimeout(renderPreview, 120);
}

function getPreviewScrollEl() {
  return rootEl?.querySelector(".note-editor-preview-wrap") || previewEl?.parentElement || null;
}

function renderPreview() {
  if (!previewEl || !state.open || !state.currentPath || state.mode === "edit") return;
  const previewWrap = getPreviewScrollEl();
  const savedScrollTop = previewWrap?.scrollTop ?? 0;
  const { body } = parseFrontmatter(state.content);
  previewEl.innerHTML = renderOptimizedNoteHtml(body, { minHeadings: 2 });
  previewEl.classList.add("note-body--optimized");
  if (previewWrap) previewWrap.scrollTop = savedScrollTop;
  void import("./math-render.js").then(({ typesetMathIn }) => {
    typesetMathIn(previewEl);
    if (previewWrap) previewWrap.scrollTop = savedScrollTop;
  });
  void import("./note-network-map.js").then(({ initNoteNetworkMaps }) => {
    initNoteNetworkMaps(previewEl);
    if (previewWrap) previewWrap.scrollTop = savedScrollTop;
  });
}

function updateDocPath() {
  const el = rootEl.querySelector("#note-editor-doc-path");
  const title = state.currentPath ? displayTitleFromContent(state.content, state.currentPath) : "未打开笔记";
  if (el.textContent !== title) el.textContent = title;
  if (state.currentPath) syncCurrentTreeFileTitle(title);
  el.title = state.currentPath || "";
}

function updatePosition() {
  if (!state.currentPath) return;
  const pos = sourceEl.selectionDirection === "backward" ? sourceEl.selectionStart : sourceEl.selectionEnd;
  const text = state.content.slice(0, pos);
  const row = text.split("\n").length;
  const col = Array.from(text.slice(text.lastIndexOf("\n") + 1)).length + 1;
  rootEl.querySelector("#note-editor-position").textContent = `第 ${row} 行 · 第 ${col} 列`;
}

function updateDirtyIndicator() {
  const hasFile = Boolean(state.currentPath);
  const el = rootEl.querySelector("#note-editor-dirty");
  rootEl.dataset.unsaved = String(state.dirty || state.saving);
  const status = state.loading ? "打开中…" : !hasFile ? "" : state.saving ? "保存中…" : state.dirty ? "未保存" : "已保存";
  if (el.textContent !== status) el.textContent = status;
  sourceEl.readOnly = !hasFile || state.loading;
  rootEl.querySelector("#note-editor-save").disabled = !state.dirty || state.saving || sourceEl.readOnly;
  rootEl.querySelector(".note-editor-toolbar-actions").hidden = !hasFile;
  rootEl.querySelector(".note-editor-panes").hidden = !hasFile;
  rootEl.querySelector(".note-editor-empty").hidden = hasFile;
  rootEl.querySelector(".note-editor-md-tools").hidden = !hasFile || state.mode === "preview";
  rootEl.querySelector("#note-editor-position").hidden = !hasFile || state.mode === "preview";
  const count = rootEl.querySelector("#note-editor-count");
  count.hidden = !hasFile;
  if (!hasFile) return;
  const { body } = parseFrontmatter(state.content);
  count.textContent = `${Array.from(body.replace(/\s/g, "")).length.toLocaleString()} 字符`;
  updatePosition();
}

async function saveCurrent() {
  if (!state.currentPath || state.saving || state.loading || !state.dirty) return;
  // The user can keep writing while disk access and page generation finish.
  const path = state.currentPath;
  const content = state.content;
  state.saving = true;
  updateDirtyIndicator();
  setStatus("保存中…");
  try {
    if (!(await ensureWritableStorage())) {
      setStatus("请连接 note_content 文件夹后保存", true);
      setLibraryOpen(true);
      return;
    }
    await saveNoteFile(path, content);
    state.savedContent = content;
    state.dirty = state.content !== content;
    await refreshTree();
    const published = await publishSavedNote(path, content);
    if (published.published) {
      setStatusHtml(
        `已保存 · <a class="note-editor-status-link" href="${escapeHtml(published.pageHref)}" target="_blank" rel="noopener">查看笔记</a>`,
      );
    } else {
      setStatus(published.message);
    }
  } catch (error) {
    setStatus(state.savedContent === content ? `笔记已保存，网页生成失败 · ${error.message}` : error.message, true);
  } finally {
    state.saving = false;
    if (state.savedContent === content && state.dirty) setStatus("还有新修改，请再次保存");
    updateDirtyIndicator();
  }
}

function canMutateFile(path) {
  if (state.saving || state.loading) {
    setStatus("请等待当前操作完成", true);
    return false;
  }
  if (state.dirty && (state.currentPath === path || state.currentPath?.startsWith(`${path}/`))) {
    setStatus("请先保存当前笔记，再更改文件或文件夹", true);
    return false;
  }
  return true;
}

async function promptNewFolder() {
  if (!(await ensureWritableStorage())) {
    setStatus("请先连接 note_content 文件夹", true);
    return;
  }
  const name = window.prompt("新建文件夹名称（可含子路径，如 数学/线性代数）");
  if (!name?.trim()) return;
  try {
    await createNoteFolder(name.trim().replace(/\\/g, "/"));
    await refreshTree();
    setStatus(`已创建文件夹 ${name.trim()}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function promptNewFile() {
  if (state.saving || state.loading) return;
  if (!(await ensureWritableStorage())) {
    setStatus("请先连接 note_content 文件夹", true);
    return;
  }
  const name = window.prompt("新建文档名称（不含 .md，可含文件夹路径）");
  if (!name?.trim()) return;
  const slug = name.trim().replace(/\\/g, "/").replace(/\.md$/i, "");
  const path = `${slug}.md`;
  const title = titleFromSlug(slug);
  const folder = slug.includes("/") ? slug.split("/").slice(0, -1).join("/") : "";
  const content = defaultNoteContent(title, folder);

  try {
    const result = await createNoteFile(path, content);
    await refreshTree();
    await openNote(result.path || path);
    if (result.downloaded) {
      setStatus("已创建并下载，请将文件放入 note_content/ 后运行 build-all.py", true);
    } else {
      const published = await publishSavedNote(result.path || path, content);
      setStatus(published.published ? `已创建 ${path}` : published.message);
    }
  } catch (error) {
    setStatus(error.message, true);
  }
}

function formatButton(command, label, name, shortcut) {
  const title = shortcut ? `${name} (Ctrl / ⌘ + ${shortcut})` : name;
  return `<button type="button" class="editor-tool" id="note-editor-md-${command}"
    data-format="${command}" title="${title}" aria-label="${name}">${label}</button>`;
}

function bindMarkdownToolbar() {
  rootEl.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    const dropdown = button.closest(".note-editor-dropdown");
    if (button.classList.contains("note-editor-dropdown-toggle")) {
      const panel = dropdown.querySelector(".note-editor-dropdown-panel");
      const willOpen = panel.hidden;
      closeAllDropdowns();
      if (willOpen) {
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
        dropdown.classList.add("is-open");
      }
      return;
    }
    if (dropdown) closeAllDropdowns();
    if (button.dataset.heading) formatLines("heading", Number(button.dataset.heading));
    if (button.dataset.format) applyFormat(button.dataset.format);
  });
  const closeOutside = (event) => {
    if (!event.target.closest(".note-editor-dropdown")) closeAllDropdowns();
  };
  document.addEventListener("click", closeOutside, { signal: listeners.signal });
  document.addEventListener("focusin", closeOutside, { signal: listeners.signal });
}

function closeAllDropdowns() {
  rootEl.querySelectorAll(".note-editor-dropdown.is-open").forEach((dropdown) => {
    dropdown.classList.remove("is-open");
    dropdown.querySelector(".note-editor-dropdown-panel").hidden = true;
    dropdown.querySelector(".note-editor-dropdown-toggle").setAttribute("aria-expanded", "false");
  });
}

function replaceRange(start, end, text, from = text.length, to = from) {
  if (sourceEl.readOnly || state.mode === "preview") return;
  sourceEl.focus({ preventScroll: true });
  sourceEl.setSelectionRange(start, end);
  // Browsers keep insertText edits in the textarea's native undo history.
  if (!document.execCommand?.("insertText", false, text)) {
    sourceEl.setRangeText(text, start, end, "end");
  }
  sourceEl.setSelectionRange(start + from, start + to);
  if (state.content !== sourceEl.value) onSourceInput();
  else updatePosition();
}

function applyFormat(command) {
  const { value, selectionStart: start, selectionEnd: end } = sourceEl;
  const selected = value.slice(start, end);
  if (["list", "ordered", "quote"].includes(command)) return formatLines(command);
  if (command === "link") {
    const label = selected || "链接文字";
    const url = "https://";
    const offset = label.length + 3;
    replaceRange(start, end, "[" + label + "](" + url + ")", offset, offset + url.length);
    return;
  }
  const marker = { bold: "**", italic: "*", "inline-code": "`" }[command];
  if (marker) {
    const before = value.slice(0, start);
    const after = value.slice(end);
    const wrapped = before.endsWith(marker) && after.startsWith(marker) &&
      !(command === "italic" && before.endsWith("**") && !before.endsWith("***"));
    if (wrapped) return replaceRange(start - marker.length, end + marker.length, selected, 0, selected.length);
    const body = selected || (command === "inline-code" ? "代码" : "文本");
    replaceRange(start, end, marker + body + marker, marker.length, marker.length + body.length);
    return;
  }
  const [open, placeholder, close] = {
    code: ["```\n", "代码内容", "\n```"],
    math: ["$$\n", "E = mc^2", "\n$$"],
    table: ["| ", "列名", " | 说明 |\n| --- | --- |\n| 内容 | 示例 |"],
  }[command];
  const prefix = (start && value[start - 1] !== "\n" ? "\n" : "") + open;
  const suffix = close + (value[end] === "\n" ? "" : "\n");
  const body = selected || placeholder;
  replaceRange(start, end, prefix + body + suffix, prefix.length, prefix.length + body.length);
}

function currentLines() {
  const { value, selectionStart: start, selectionEnd: end } = sourceEl;
  const left = value.slice(0, start).lastIndexOf("\n") + 1;
  const right = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end);
  const stop = right === -1 ? value.length : right;
  return { left, stop, lines: value.slice(left, stop).split("\n"), start, end };
}

function formatLines(command, level) {
  const { left, stop, lines, start, end } = currentLines();
  const marker = { list: /^\s*[-*+]\s+/, ordered: /^\s*\d+\.\s+/, quote: /^>\s?/ }[command];
  const remove = marker && lines.every((line) => !line.trim() || marker.test(line)) && lines.some((line) => marker.test(line));
  let number = 0;
  let selection = "";
  const text = lines.map((line) => {
    if (!line.trim() && lines.length > 1) return line;
    if (command === "heading") {
      const content = line.replace(/^#{1,6}\s+/, "");
      if (!level) return content;
      if (!content) selection = "标题";
      return "#".repeat(level) + " " + (content || selection);
    }
    if (command === "quote") {
      if (remove) return line.replace(marker, "");
      if (!line) selection = "引用内容";
      return "> " + (line || selection);
    }
    const [, indent, body] = line.match(/^(\s*)(?:(?:[-*+]|\d+\.)\s+)?(.*)$/);
    if (remove) return indent + body;
    if (!body) selection = "列表项";
    const prefix = command === "ordered" ? ++number + ". " : "- ";
    return indent + prefix + (body || selection);
  }).join("\n");
  const from = start !== end ? 0 : text.length - selection.length;
  replaceRange(left, stop, text, from, text.length);
}

const listLine = /^(\s*)([-*+]|\d+\.)(\s+)(.*)$/;

function handleListTab(event) {
  const { left, stop, lines, start, end } = currentLines();
  if (!lines.some((line) => listLine.test(line))) return;
  event.preventDefault();
  const text = lines.map((line) => event.shiftKey ? line.replace(/^(?: {1,2}|\t)/, "") : "  " + line).join("\n");
  const delta = text.length - (stop - left);
  if (delta === 0) return;
  const cursor = Math.max(0, start - left + delta);
  if (start === end) replaceRange(left, stop, text, cursor);
  else replaceRange(left, stop, text, 0, text.length);
}

function handleListEnter(event) {
  const { left, stop, lines, start, end } = currentLines();
  if (start !== end) return;
  const match = lines[0].match(listLine);
  if (!match) return;
  const [, indent, marker, space, body] = match;
  if (start < left + indent.length + marker.length + space.length) return;
  event.preventDefault();
  if (!body.trim()) return replaceRange(left, stop, "");
  const next = marker.endsWith(".") ? (Number.parseInt(marker, 10) + 1) + "." : marker;
  replaceRange(start, end, "\n" + indent + next + " ");
}

async function promptMoveCurrent() {
  if (!state.currentPath) {
    setStatus("请先打开要移动的文档", true);
    return;
  }
  await promptMoveFile(state.currentPath);
}

function defaultRenameName(path, isFolder) {
  const base = path.split("/").pop();
  if (isFolder) return base;
  return base.replace(/\.md$/i, "");
}

function remapPathUnderFolder(path, oldFolder, newFolder) {
  if (!path) return path;
  if (path === oldFolder || path.startsWith(`${oldFolder}/`)) {
    return `${newFolder}${path.slice(oldFolder.length)}`;
  }
  return path;
}

function filesUnderFolder(folder, files) {
  const prefix = `${folder}/`;
  return files.filter((f) => f.path.startsWith(prefix));
}

async function syncPublishAfterFileRename(oldPath, newPath) {
  const oldSlug = oldPath.replace(/\.md$/i, "");
  const { content } = await readNoteFile(newPath);
  await publishSavedNote(newPath, content);
  if (hasSiteDirectory()) {
    await deleteSiteNotePage(oldSlug);
  }
}

async function syncPublishAfterFolderRename(oldFolder, newFolder, affectedFiles) {
  const rebuilt = await rebuildNotesIndex();
  if (rebuilt) return;

  for (const file of affectedFiles) {
    const oldPath = file.path;
    const newPath = `${newFolder}/${oldPath.slice(oldFolder.length + 1)}`;
    const oldSlug = oldPath.replace(/\.md$/i, "");
    try {
      const { content } = await readNoteFile(newPath);
      await publishSavedNote(newPath, content);
      if (hasSiteDirectory()) {
        await deleteSiteNotePage(oldSlug);
      }
    } catch {
      /* skip unreadable */
    }
  }
}

async function promptRenameCurrent() {
  if (!state.currentPath) {
    setStatus("请先打开要重命名的文档", true);
    return;
  }
  await promptRenameFile(state.currentPath);
}

async function promptRenameFile(path) {
  if (!canMutateFile(path)) return;
  if (!(await ensureWritableStorage())) return;
  const currentName = defaultRenameName(path, false);
  const newName = window.prompt("重命名文档（不含 .md）", currentName);
  if (!newName?.trim() || newName.trim() === currentName) return;
  try {
    const result = await renameNoteFile(path, newName.trim());
    if (state.currentPath === path) {
      state.currentPath = result.path;
      updateDocPath();
      updateDirtyIndicator();
    }
    await syncPublishAfterFileRename(path, result.path);
    await afterTreeMutation(`已重命名为 ${result.path}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function promptRenameFolder(folder) {
  if (!canMutateFile(folder)) return;
  if (!(await ensureWritableStorage())) return;
  const currentName = defaultRenameName(folder, true);
  const newName = window.prompt("重命名文件夹", currentName);
  if (!newName?.trim() || newName.trim() === currentName) return;
  const affected = filesUnderFolder(folder, state.tree.files);
  try {
    const result = await renameNoteFolder(folder, newName.trim());
    if (state.currentPath) {
      state.currentPath = remapPathUnderFolder(state.currentPath, folder, result.path);
      updateDocPath();
    }
    await syncPublishAfterFolderRename(folder, result.path, affected);
    await afterTreeMutation(`已重命名文件夹为 ${result.path}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function promptMoveFile(path) {
  if (!canMutateFile(path)) return;
  if (!(await ensureWritableStorage())) return;
  const toFolder = window.prompt(
    "移动到文件夹（留空表示根目录）\n例如：数学/线性代数",
    path.includes("/") ? path.split("/").slice(0, -1).join("/") : "",
  );
  if (toFolder === null) return;
  try {
    const result = await moveNoteFile(path, toFolder.trim());
    if (state.currentPath === path) {
      state.currentPath = result.path;
      updateDocPath();
      updateDirtyIndicator();
    }
    const { content } = await readNoteFile(result.path);
    await publishSavedNote(result.path, content);
    await afterTreeMutation(`已移动至 ${result.path}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function promptDeleteCurrent() {
  if (!state.currentPath) {
    setStatus("请先打开要删除的文档", true);
    return;
  }
  await deleteFile(state.currentPath);
}

function clearCurrentNote() {
  state.currentPath = null;
  state.content = state.savedContent = "";
  state.dirty = false;
  sourceEl.value = "";
  previewEl.replaceChildren();
  updateDocPath();
  updateDirtyIndicator();
  setLibraryOpen(true);
}

async function deleteFile(path) {
  if (!canMutateFile(path)) return;
  if (!(await ensureWritableStorage())) return;
  if (!window.confirm(`确定删除文档「${path}」？此操作不可撤销。`)) return;
  try {
    await deleteNoteFile(path);
    if (state.currentPath === path) clearCurrentNote();
    await afterTreeMutation(`已删除 ${path}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

async function deleteFolder(folder) {
  if (!canMutateFile(folder)) return;
  if (!(await ensureWritableStorage())) return;
  if (!window.confirm(`确定删除文件夹「${folder}」及其全部内容？此操作不可撤销。`)) return;
  try {
    await deleteNoteFolder(folder);
    if (state.currentPath?.startsWith(`${folder}/`)) clearCurrentNote();
    await afterTreeMutation(`已删除文件夹 ${folder}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

function setStatus(text, isError = false) {
  state.status = text;
  if (statusEl) {
    statusEl.textContent = text;
    statusEl.title = text;
    statusEl.classList.toggle("is-error", isError);
  }
}

function setStatusHtml(html, isError = false) {
  state.status = html;
  if (statusEl) {
    statusEl.innerHTML = html;
    statusEl.title = statusEl.textContent;
    statusEl.classList.toggle("is-error", isError);
  }
}

export function openNoteEditorWorkspace() {
  setEditorOpen(true);
}

export async function openNoteInEditor(slug) {
  setEditorOpen(true);
  scrollEditorSectionIntoView();
  await openNoteFromSlug(slug);
}
