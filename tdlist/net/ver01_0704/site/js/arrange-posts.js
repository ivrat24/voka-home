import { fetchJson, isFileProtocol, isLocalDevHost, loadEmbeddedJson } from "./runtime.js";

const API = "/api/arrange/posts";
const CONTENT = "content/virtual-arrange/";
const LIMIT = 50 * 1024 * 1024;
const AUDIO = /\.(mp3|m4a|wav|ogg|flac)$/i;
const SCORE = /\.(pdf|png|jpe?g|webp)$/i;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function action(text, handler) {
  const btn = element("button", "arrange-action", text);
  btn.type = "button";
  btn.addEventListener("click", handler);
  return btn;
}

// Store Files directly. Browser-only posts are never included in a site sync.
async function browserPosts(operation, value) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open("voka-arrangements", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("posts", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("posts", operation === "getAll" ? "readonly" : "readwrite");
      const store = tx.objectStore("posts");
      const request = operation === "getAll" ? store.getAll() : store[operation](value);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function serverRequest(endpoint, options) {
  const response = await fetch(endpoint, { cache: "no-store", ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "无法连接本地编曲服务，请刷新后再试。");
  return data;
}

function encodeFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, base64: reader.result.split(",")[1] });
    reader.onerror = () => reject(new Error("无法读取附件，请重新选择。"));
    reader.readAsDataURL(file);
  });
}

async function savePost(values, server) {
  if (!server) {
    const local = { ...values, id: crypto.randomUUID(), createdAt: new Date().toISOString(), local: true };
    await browserPosts("add", local);
    return local;
  }
  const data = await serverRequest(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...values,
      audio: values.audio ? await encodeFile(values.audio) : null,
      scores: await Promise.all(values.scores.map(encodeFile)),
    }),
  });
  if (!data.post) throw new Error("本地服务没有返回作品，请刷新后检查。");
  return data.post;
}

function selection(form) {
  const audio = form.elements.audio.files[0] || null;
  const scores = [...form.elements.scores.files];
  const files = audio ? [audio, ...scores] : scores;
  if (!files.length) throw new Error("请先选择音频或曲谱。");
  if ((audio && !AUDIO.test(audio.name)) || scores.some((file) => !SCORE.test(file.name))) {
    throw new Error("不支持此附件格式，请按提示重新选择。");
  }
  if (files.some((file) => !file.size)) throw new Error("无法上传空文件。");
  if (files.reduce((sum, file) => sum + file.size, 0) > LIMIT) {
    throw new Error("附件大小合计超过 50 MB，请压缩或拆分作品。");
  }
  return { audio, scores };
}

function fileUrl(file, base, urls) {
  if (file instanceof Blob) {
    const url = URL.createObjectURL(file);
    urls.push(url);
    return url;
  }
  if (!/^[0-9a-f]{32}\/(audio|score-\d+)\.[a-z0-9]+$/.test(file.file)) return "";
  return base + file.file;
}

function revoke(urls) {
  urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
}

function downloaded(file, url) {
  const link = element("a", "arrange-action", "下载");
  link.href = url;
  link.download = file.name;
  link.setAttribute("aria-label", "下载 " + file.name);
  return link;
}

function preview(viewer, file, url) {
  viewer.querySelector("strong").textContent = file.name;
  const pdf = /\.pdf$/i.test(file.name);
  const media = document.createElement(pdf ? "iframe" : "img");
  if (pdf) media.title = file.name;
  else media.alt = file.name;
  media.src = url;
  viewer.querySelector("#arrange-viewer-body").replaceChildren(media);
  viewer.showModal();
}

function renderAttachments(target, post, base, urls, viewer) {
  const { audio, scores } = post;
  if (audio) {
    const url = fileUrl(audio, base, urls);
    if (url) {
      const line = element("div", "arrange-attachment");
      line.append(element("span", "", audio.name), downloaded(audio, url));
      const player = element("audio");
      player.controls = true;
      player.preload = "none";
      player.src = url;
      player.setAttribute("aria-label", audio.name);
      target.append(line, player);
    }
  }
  for (const score of scores || []) {
    const url = fileUrl(score, base, urls);
    if (!url) continue;
    const line = element("div", "arrange-attachment");
    const open = action("预览", () => preview(viewer, score, url));
    open.setAttribute("aria-label", "预览 " + score.name);
    line.append(element("span", "", score.name), open, downloaded(score, url));
    target.append(line);
  }
}

function renderPost(post, base, viewer, remove) {
  const article = element("article", "arrange-panel arrange-post");
  const head = element("header", "arrange-tools");
  const date = new Date(post.createdAt);
  const time = element("time", "arrange-meta", date.toLocaleString("zh-CN", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }));
  time.dateTime = post.createdAt;
  head.append(element("h3", "", post.title), time);
  article.append(head);
  if (post.content) article.append(element("p", "arrange-content", post.content));
  const urls = [];
  renderAttachments(article, post, base, urls, viewer);
  if (remove) {
    const footer = element("footer", "arrange-tools");
    const button = action("删除", async () => {
      if (!window.confirm("确定删除《" + post.title + "》及其附件吗？")) return;
      button.disabled = true;
      try {
        await remove(post);
        revoke(urls);
        article.remove();
      } catch (error) {
        button.disabled = false;
        window.alert(error.message || "删除失败，请稍后重试。");
      }
    });
    footer.append(element("span", "arrange-meta", post.local ? "仅此浏览器" : "站点目录"), button);
    article.append(footer);
  }
  return { article, urls };
}

export async function initArrangePosts(basePath = "") {
  const page = document.querySelector(".arrange-page");
  if (!page || page.dataset.postsReady) return;
  page.dataset.postsReady = "true";
  const base = new URL(basePath + CONTENT, location.href).href;
  const stream = page.querySelector("#arrange-posts");
  const form = page.querySelector("#arrange-editor");
  const compose = page.querySelector("#arrange-compose");
  const submit = form.querySelector('[type="submit"]');
  const status = page.querySelector("#arrange-status");
  const attachments = page.querySelector("#arrange-attachments");
  const viewer = page.querySelector("#arrange-viewer");
  const draftUrls = [];
  const postUrls = [];
  const editor = isLocalDevHost();
  let server = false;
  let browserAvailable = false;
  let posts = [];

  function toggleComposer(show) {
    form.hidden = !show;
    compose.setAttribute("aria-expanded", String(show));
    compose.textContent = show ? "收起编辑" : "＋ 发作品";
    if (show) form.elements.title.focus();
    else attachments.querySelector("audio")?.pause();
  }

  function updateCount() {
    page.querySelector("#arrange-count").textContent = posts.length + " 篇";
    if (posts.length) {
      stream.querySelector(".arrange-empty")?.remove();
    } else {
      stream.replaceChildren(element("p", "arrange-panel arrange-empty",
        editor ? "还没有作品。点击「发作品」上传音频或曲谱。" : "还没有发布作品。"));
    }
  }

  async function remove(post) {
    if (post.local) await browserPosts("delete", post.id);
    else await serverRequest(API + "/" + post.id, { method: "DELETE" });
    posts = posts.filter((entry) => entry !== post);
    status.textContent = "已删除作品。";
    updateCount();
  }

  function insert(post, first = false) {
    const managed = editor && (post.local || server);
    const { article, urls } = renderPost(post, base, viewer, managed ? remove : null);
    postUrls.push(urls);
    if (first) stream.prepend(article);
    else stream.append(article);
  }

  viewer.querySelector("button").addEventListener("click", () => viewer.close());
  viewer.addEventListener("close", () => viewer.querySelector("#arrange-viewer-body").replaceChildren());
  // SPA navigation replaces <main> without reloading the page.
  const observer = new MutationObserver(() => {
    if (page.isConnected) return;
    observer.disconnect();
    page.querySelectorAll("audio").forEach((player) => player.pause());
    postUrls.forEach(revoke);
    revoke(draftUrls);
  });
  observer.observe(document.body, { childList: true });
  page.addEventListener("play", (event) => {
    page.querySelectorAll("audio").forEach((player) => {
      if (player !== event.target) player.pause();
    });
  }, true);

  if (editor) compose.addEventListener("click", () => toggleComposer(form.hidden));
  try {
    let feed;
    if (editor && !isFileProtocol()) {
      const response = await fetch(API, { cache: "no-store", signal: AbortSignal.timeout(3000) });
      if (response.ok && response.headers.get("Content-Type")?.includes("application/json")) {
        feed = await response.json();
        server = Array.isArray(feed.posts);
      } else if (response.status === 500) {
        throw new Error("作品清单读取失败，请检查 posts.json。");
      }
    }
    if (!server) {
      feed = isFileProtocol()
        ? await loadEmbeddedJson("arrangePosts")
        : await fetchJson(base + "posts.json", "arrangePosts");
    }
    posts = feed?.posts || [];
  } catch (error) {
    status.textContent = "无法读取站点作品，请刷新后重试。";
  }
  if (editor) {
    try {
      const local = await browserPosts("getAll");
      posts = [...posts, ...local];
      browserAvailable = true;
    } catch {
      if (!server) status.textContent = "当前浏览器无法保存作品，请启动本站本地服务。";
    }
  }
  if (!page.isConnected) return;
  stream.replaceChildren();
  posts.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).forEach((post) => insert(post));
  updateCount();
  if (!editor) return;

  page.querySelector("#arrange-storage").textContent = server
    ? "保存到站点目录，同步发布后访客可见。"
    : "仅保存到当前浏览器。要发布到站点，请通过本地服务上传。";
  submit.textContent = server ? "发布作品" : "保存到浏览器";
  submit.disabled = !(server || browserAvailable);
  function clearPreview() {
    attachments.replaceChildren();
    revoke(draftUrls);
  }
  form.addEventListener("reset", clearPreview);
  form.addEventListener("change", (event) => {
    if (event.target.type !== "file") return;
    clearPreview();
    status.textContent = "";
    if (!form.elements.audio.files.length && !form.elements.scores.files.length) return;
    try {
      renderAttachments(attachments, selection(form), base, draftUrls, viewer);
    } catch (error) {
      status.textContent = error.message;
    }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const title = form.elements.title.value.trim();
    if (!title) {
      form.elements.title.focus();
      status.textContent = "请填写作品标题。";
      return;
    }
    const content = form.elements.content.value.trim();
    try {
      const files = selection(form);
      status.textContent = "正在保存作品…";
      Array.from(form.elements).forEach((input) => { input.disabled = true; });
      const post = await savePost({ title, content, ...files }, server);
      if (!page.isConnected) return;
      posts.unshift(post);
      updateCount();
      insert(post, true);
      form.reset();
      toggleComposer(false);
      status.textContent = server ? "已保存到站点目录，同步发布后访客可见。" : "已保存到当前浏览器。";
      stream.firstElementChild?.scrollIntoView({ block: "nearest" });
    } catch (error) {
      status.textContent = error.message || "保存作品失败，请检查附件后重试。";
    } finally {
      Array.from(form.elements).forEach((input) => { input.disabled = false; });
    }
  });
}
