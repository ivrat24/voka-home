import { initCursorTrail } from "./cursor-trail.js";
import {
  applyBackground,
  getPageIdFromUrl,
  getSiteBasePath,
  initTheme,
  initSiteHeaderOffset,
  loadSiteConfig,
  refreshSiteHeaderOffset,
  updateNavActive,
} from "./layout.js";
import { initMusicPlayer, refreshHeroNowPlaying } from "./music-player.js";
import { initTimerWidget } from "./timer-widget.js";
import { loadCourseNoteIndex } from "./course-notes.js";
import { applySiteAccessMode, canEditNotes } from "./runtime.js";
import { initSpaNavigation } from "./spa-nav.js";

let siteConfig = null;
let shellReady = false;
let live2dShellPromise = null;

export async function bootstrap(pageId) {
  applySiteAccessMode();
  await ensureShell();

  const resolvedPageId = pageId || getPageIdFromUrl();
  updateNavActive(resolvedPageId);
  await enterPage(resolvedPageId);
}

async function ensureShell() {
  if (shellReady) return;
  shellReady = true;

  initCursorTrail();

  // 勿阻塞首页课程/公告渲染；播放器可在后台挂载
  void initMusicPlayer().catch((error) => {
    console.warn("[Music] 播放器初始化失败:", error);
  });

  try {
    initTimerWidget();
  } catch (error) {
    console.warn("[Timer] 计时器初始化失败:", error);
  }

  initTheme(null);
  initSiteHeaderOffset();

  siteConfig = await loadSiteConfig(getSiteBasePath());
  if (siteConfig) {
    initTheme(siteConfig);
    applyBackground(siteConfig, getSiteBasePath());
  }

  initSpaNavigation(async (nextPageId, context) => {
    await enterPage(nextPageId, context);
  });

  // Live2D（pixi/cubism 体积大）等首屏「加载中」内容完成后再拉，避免抢带宽
}

function ensureLive2DShell() {
  if (!live2dShellPromise) {
    live2dShellPromise = (async () => {
      const { mountLive2DNav, loadLive2DPet } = await import("./live2d-settings.js");
      mountLive2DNav();
      refreshSiteHeaderOffset();
      await loadLive2DPet(getSiteBasePath());
      refreshSiteHeaderOffset();
    })().catch((error) => {
      console.warn("[Live2D] 设置初始化失败:", error);
      live2dShellPromise = null;
    });
  }
  return live2dShellPromise;
}

function waitForDomPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(resolve);
    });
  });
}

async function mountArrangeInstruments() {
  await waitForDomPaint();
  if (!document.getElementById("keyboard-piano")) return;
  try {
    const { initArrangeInstruments, resetArrangeInstrumentBoards } = await import("./piano-keyboard.js");
    resetArrangeInstrumentBoards();
    initArrangeInstruments();
  } catch (error) {
    console.warn("[Arrange] 乐器模块初始化失败:", error);
  }
}

async function refreshShellLive2D() {
  try {
    const { mountLive2DNav } = await import("./live2d-settings.js");
    const { isLive2DPetReady, refreshLive2DPetLayout } = await import("./live2d-pet.js");
    mountLive2DNav();
    refreshSiteHeaderOffset();
    await ensureLive2DShell();
    if (isLive2DPetReady()) {
      refreshLive2DPetLayout();
    }
  } catch (error) {
    console.warn("[Live2D] 桌宠刷新失败:", error);
  }
}

async function enterPage(pageId, context = {}) {
  const basePath = getSiteBasePath(context.url || window.location.href);

  if (siteConfig) {
    applyBackground(siteConfig, basePath);
  }

  if (pageId === "home" && context.doc) {
    ensureHomeExtras(context.doc);
  }

  refreshHeroNowPlaying();

  if (pageId === "home") {
    // 并行加载，避免某一接口卡住导致整页停在「加载中」
    await Promise.allSettled([
      import("./home-updates.js").then((m) => m.initHomeUpdates()),
      import("./home-mood-board.js").then((m) => m.initHomeMoodBoard()),
    ]);
    if (canEditNotes()) {
      const { initGitHubSync } = await import("./github-sync.js");
      initGitHubSync(siteConfig);
    }
  } else if (pageId === "course") {
    await loadCourseNoteIndex(basePath);
    if (canEditNotes()) {
      const { initNoteEditor } = await import("./note-editor.js");
      await initNoteEditor();
    }
  } else if (pageId === "course-detail") {
    const { loadCourseDetail } = await import("./course-notes.js");
    await loadCourseDetail(basePath);
  } else if (pageId === "notebook-view") {
    const { loadNotebookView } = await import("./notebook-view.js");
    await loadNotebookView(basePath);
  } else if (pageId === "course-note") {
    const { initNotePageActions, hydrateNotePageMeta } = await import("./note-download.js");
    initNotePageActions(basePath);
    await hydrateNotePageMeta(basePath);
    const { typesetMathIn } = await import("./math-render.js");
    typesetMathIn(document.querySelector(".note-body"));
    const { initNoteNetworkMaps } = await import("./note-network-map.js");
    initNoteNetworkMaps(document);
  } else if (pageId === "virtual-arrange") {
    await Promise.all([
      mountArrangeInstruments(),
      import("./arrange-posts.js").then(({ initArrangePosts }) => initArrangePosts(basePath)),
    ]);
  } else if (pageId === "mouse-diary") {
    const { initMouseDiary } = await import("./mouse-diary.js");
    await initMouseDiary();
  }

  void refreshShellLive2D();
}

function ensureHomeExtras(doc) {
  if (!document.getElementById("github-sync-dialog")) {
    const dialog = doc.getElementById("github-sync-dialog");
    if (dialog) {
      document.body.appendChild(document.importNode(dialog, true));
    }
  }
  if (!document.getElementById("home-update-dialog")) {
    const updateDialog = doc.getElementById("home-update-dialog");
    if (updateDialog) {
      document.body.appendChild(document.importNode(updateDialog, true));
    }
  }
}
