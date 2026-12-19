# Voka 个人主页 ver01_0704

当前版本为 **v1.01.0**。首页、课程、智能体、编曲和事件簿均可免密浏览。点击屏幕底部的予愿安洁莉娜即可打招呼。启用系统的“减少动态效果”后，人物会停在原地。

## 本地编辑与作品发布

在本目录运行 `python sync/server.py`，用浏览器访问 [本地首页](http://127.0.0.1:8765/index.html)。

- **课程**支持按课程名、笔记标题、标签、摘要或附件名搜索。在 Markdown 工作区中选择笔记，切换编辑、分屏或预览，按 `Ctrl+S` 或 `⌘+S` 保存。笔记与附件在 `site/note_content/`，生成的阅读页在 `site/pages/notes/`。
- **智能体**的“许愿池”分为“计算机”和“数学证明”两个专题。原始 PDF 存放在 `site/assets/papers/`。在 `site/pages/agent-lab.html` 中，各专题按 PDF 生成时间（北京时间）倒序列出手稿版本、阅读与下载链接。
- **编曲**支持折叠钢琴键盘。选择「发作品」，填写标题并添加一份音频、多份图片或 PDF 曲谱，可以只传音频或只传曲谱。单篇附件合计不超过 50 MB。本地服务将作品和清单写入 `site/content/virtual-arrange/`，同步发布后访客可以播放、预览和下载。双击 HTML 或仅用静态服务时，新增作品保存在当前浏览器中，不会随站点同步。
- **事件簿**在本地管理待办、备忘、计划、公告和心情贴。读者端展示导出的公告与心情贴。GitHub Pages 会发布 `site/` 下所有受 Git 跟踪的内容。事件簿只跟踪公开说明、更新公告及 `announcements.json` 和 `mood-board.json`。其他原稿由 `.gitignore` 排除，请单独备份。旧提交中已收录的文件仍可通过仓库历史查看。

## 目录结构

```
ver01_0704/
├── site/           # 站点目录
│   ├── index.html
│   ├── css/
│   ├── js/
│   ├── note_content/   # 课程 Markdown 和附件
│   ├── content/        # 事件簿与编曲作品
│   └── config/         # 站点配置 site.json
└── sync/           # GitHub 同步工具
    ├── publish.ps1
    └── server.py
```

## 本地预览

### 方式一：双击打开（离线）

1. 在项目目录安装构建依赖并生成离线资源。更新笔记、作品或音乐后应重新构建。

```powershell
npm ci --prefix sync
python sync/build-all.py
```

2. 用 **Chrome 或 Edge** 双击打开：

```
site/index.html
```

请从 `index.html` 进入站点，再通过导航访问课程、笔记等页面。离线模式下笔记编辑需连接 `note_content` 文件夹。

### 方式二：本地开发服务器（可编辑笔记）

```powershell
python sync/server.py
```

浏览器打开 `http://127.0.0.1:8765/index.html`

### 方式三：简易静态服务

```powershell
Set-Location site
python -m http.server 8080
```

浏览器打开 `http://localhost:8080/index.html`

## GitHub 同步与发布

本仓库已启用 GitHub Pages。提交站点改动后运行 `git push origin main` 即可触发部署。公网地址为 [鼠窝](https://ivrat24.github.io/voka-home/)。

### 方式一：网页凭据窗口 + 本地服务

1. 在 [GitHub Settings > Tokens](https://github.com/settings/tokens) 创建 PAT（勾选 `repo`）
2. 启动同步服务：

```powershell
python sync/server.py
```

3. 打开主页，点击「GitHub 同步」，填入用户名与 Token

### 方式二：直接运行发布脚本

```powershell
Set-Location ../../..
.\tdlist\net\ver01_0704\sync\publish.ps1 -Username <用户名> -Token <PAT> -Repo voka-home -CreateRepo -EnablePages
```

> **安全提示**：GitHub 已不支持账号密码进行 Git 操作，请使用 Personal Access Token。切勿将 Token 提交到仓库。

## GitHub Pages

推送后，在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。

站点 URL：`https://<username>.github.io/<repo>/`

## 角色素材

底部人物使用 ArkMates 本地素材库中予愿安洁莉娜的默认模型（`1015_aglna2`）。`site/assets/angelina/` 中的两张 WebP 分别由 Move、Interact 动作逐帧渲染。点击时仅播放招呼动作并显示文字气泡。《明日方舟》相关角色及美术版权归上海鹰角网络科技有限公司等原权利人所有。

## 版本说明

- **ver01_0704 / v1.01.0** · 新版排版、课程搜索、Markdown 工作区、编曲作品动态与事件簿筛选
