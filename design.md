# Agent Orchestrator — Web 前端设计文档（design.md）

> 适用范围：`apps/web`（React + Vite + TypeScript + Tailwind CSS）。
> 本文档沉淀当前已实现的设计语言与布局规范，作为后续页面开发的统一依据。
> 整体风格为**暗色主题（Dark）**，强调克制、紧凑、信息密度高的企业级控制台观感。

---

## 1. 设计原则

- **暗色优先**：所有界面以深色背景为底，减少长时间使用的视觉疲劳。
- **单栏主导航 + 顶部账号条**：全局使用「左侧固定导航 + 顶部 Header（账号/登出）」的应用外壳（AppShell），所有业务页都套用它。
- **自适应（Responsive）**：桌面端固定侧边栏；移动端侧边栏收起为抽屉（汉堡菜单触发），内容区单列自适应。
- **一致性**：颜色、圆角、间距、交互态全部复用设计 token，禁止在组件里写死裸色值（如 `bg-[#161618]`）。

---

## 2. 设计 Token

来源：`apps/web/tailwind.config.js` 的 `theme.extend.colors` 与 `src/index.css`。

### 2.1 颜色

| Token        | 值         | 用途                                   |
| ------------ | ---------- | -------------------------------------- |
| `bg`         | `#0a0a0b`  | 页面最底层背景                         |
| `panel`      | `#121214`  | 侧边栏、Header 等面板背景             |
| `card`       | `#161618`  | 卡片 / 激活态 / 浮层背景               |
| `line`       | `#26262b`  | 所有边框 / 分割线                     |
| `muted`      | `#8a8a93`  | 次级文字、占位、说明                   |
| `accent`     | `#6366f1`  | 主题强调色（indigo）                  |
| 文字主色     | `zinc-100` / `zinc-200` | 标题 / 正文               |
| 危险色       | `red-400`  | 错误提示、退出登录                     |
| 渐变品牌色   | `from-indigo-500 to-violet-600` | Logo / 头像填充 |

> 说明：强调色在组件中直接用 Tailwind 原生 `indigo-500/600`、`violet-600`、`zinc-*` 系列，与 token `accent` 同源。

### 2.2 字体与排版

- 字体族：`Inter, system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`（`font-sans`）。
- 基础字号：正文 `text-sm`，标题 `text-base`~`text-xl`，说明 `text-xs`。
- 行高：紧凑，卡片内标题用 `tracking-tight`。

### 2.3 圆角与间距

- 圆角：小组件 `rounded-lg`（按钮、导航项、输入框），卡片 / 浮层 `rounded-xl`。
- 间距：面板内边距 `p-4` / `px-3 py-2`；页面内容区 `px-4 sm:px-6 lg:px-8 py-6`。
- 侧边栏宽度：桌面 `w-60`（240px），移动抽屉 `w-64`（256px）。
- Header 高度：`h-14`（56px）。

---

## 3. 布局结构（AppShell）

文件：`src/components/layout/AppShell.tsx`、`Sidebar.tsx`、`Header.tsx`。

```
┌───────────────┬───────────────────────────────────────────┐
│               │  Header（左：汉堡[移动] · 右：账号头像+菜单） │
│   Sidebar     ├───────────────────────────────────────────┤
│  (240px)      │                                           │
│  - Logo       │   内容区（占满自适应宽度，左右留白，可滚）   │
│  - 导航项     │                                           │
│  - 底部说明   │                                           │
└───────────────┴───────────────────────────────────────────┘
```

- 根容器：`h-screen flex bg-bg`，左侧栏 + 右侧「Header + 内容」两栏。
- 桌面（`lg` 及以上）：侧边栏常驻（`hidden lg:flex w-60`）。
- 移动（`<lg`）：侧边栏隐藏，由 Header 汉堡按钮唤出抽屉（带半透明遮罩 `bg-black/50`，点击遮罩关闭）。
- 内容区：`<main className="flex-1 overflow-y-auto">` → 内层 `w-full px-4 sm:px-6 lg:px-8 py-6 min-h-full`（**不限制最大宽度，占满自适应空间**，仅保留左右留白避免贴边）。对话页用 `h-full` 精确填满；设置页过长时随内容滚动。

### 3.1 左侧导航栏（Sidebar）

- 顶部：品牌区 —— 渐变圆角方块（`Boxes` 图标）+ 文字 `Agent Orchestrator`。
- 导航项（NavLink 实现，自动高亮当前路由）：
  - 主区：**对话** `/chat`（图标 `MessageSquare`）
  - 分组「设置」：
    - 模型 Provider `/settings/provider`（`KeyRound`）
    - 个人信息 `/settings/profile`（`User`）
    - 工作空间 `/settings/workspace`（`Users`）
    - 成本限额 `/settings/billing`（`Wallet`）
    - 审批策略 `/settings/approval`（`GitBranch`）
    - 通知设置 `/settings/notify`（`Bell`）
- 导航项样式（复用既有规范）：
  - 常态：`text-muted hover:bg-card hover:text-zinc-200`
  - 激活：`bg-card text-white border border-line`
  - 结构：`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm`，图标 `w-4 h-4 shrink-0`，文字 `truncate`。

### 3.2 顶部 Header（账号 + 登出）

- 左：移动端汉堡按钮（`lg:hidden`，图标 `Menu`），触发侧边栏抽屉。
- 右：账号区（点击展开下拉菜单）：
  - 头像：圆形 `w-8 h-8 rounded-full`，渐变填充，显示姓名/邮箱首字母大写。
  - 文字（≥`sm` 显示）：第一行姓名（无姓名则显示邮箱），第二行邮箱（`text-xs text-muted`）。
  - 下拉菜单（`absolute right-0 mt-2 w-60 rounded-xl border border-line bg-card`）：
    - 账号信息块（姓名 + 邮箱）
    - **退出登录**按钮（`text-red-400`，图标 `LogOut`），点击后清除 token、清空 store 用户与工作空间、跳转 `/login`。
  - 交互：用 `useState` + 全屏透明遮罩（`fixed inset-0 z-40`）实现点击外部关闭。

### 3.3 账号数据来源

- 登录/注册成功：接口返回 `user{ id, email, name? }`，写入 zustand（`useStore.setUser`）。
- 刷新页面：`AppShell` 挂载时若已登录但 store 无用户，调用 `GET /api/auth/me` 拉取并写入。
- 登出：`auth.clear()` 清除 `localStorage` token，并重置 store。

---

## 4. 路由与页面映射

来源：`src/App.tsx`。

| 路径                  | 页面                       | 是否在 AppShell 内 |
| --------------------- | -------------------------- | ------------------ |
| `/login`              | 登录 / 注册                | 否（独立全屏）     |
| `/chat`               | 对话工作台（ChatPage）     | 是                 |
| `/settings/provider`  | 模型 Provider 配置（多命名集 + 激活集） | 是                 |
| `/settings/profile`   | 个人信息（基础实现）         | 是                 |
| `/settings/workspace` | 工作空间（基础实现）         | 是                 |
| `/settings/billing`   | 成本限额（后端+页面已实现）   | 是                 |
| `/settings/approval`  | 审批策略（后端+页面已实现）   | 是                 |
| `/settings/notify`    | 通知设置（后端+页面已实现）   | 是                 |
| `*`                   | 重定向到 `/chat`           | —                 |

- 受保护路由由 `RequireAuth` 包裹（未登录跳转 `/login`）。
- `/settings` 由 `SettingsLayout` 承载，现已简化为直接渲染子路由（`Outlet`），导航由全局 Sidebar 提供。

---

## 5. 组件规范（复用约定）

### 5.1 Button（`src/components/ui/button.tsx`）

- 基础：`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium`。
- 变体：
  - `default`：`bg-indigo-600 hover:bg-indigo-500 text-white`（主操作）
  - `outline`：`border border-line text-zinc-200 hover:bg-card`
  - `ghost`：`text-zinc-300 hover:bg-card`

### 5.2 Card（`src/components/ui/card.tsx`）

- `Card`：`rounded-xl border border-line bg-card`
- `CardHeader`：`p-4`；`CardTitle`：`text-sm font-medium text-zinc-100`；`CardContent`：`p-4 pt-0`

### 5.3 输入框 / 开关 / 徽标

- `Input`：暗色输入，`bg-bg border border-line rounded-lg`，聚焦 `focus:border-indigo-500`。
- `Badge` / `Switch` / `Select`：沿用现有 `src/components/ui/*` 风格，保持 `line` 边框与暗色底。

---

## 6. 响应式断点

| 断点            | 布局表现                                         |
| --------------- | ------------------------------------------------ |
| `< lg` (≤1024)  | 侧边栏隐藏 → 汉堡抽屉；内容单列；Header 显示汉堡 |
| `≥ lg` (≥1024)  | 侧边栏常驻 240px；Header 隐藏汉堡；内容占满自适应宽度 |
| `sm` (≥640)     | Header 账号区显示姓名/邮箱文字（移动小屏仅头像） |
| 内容内边距      | `px-4` → `sm:px-6` → `lg:px-8`，内容 **满宽自适应**（无最大宽度限制） |

---

## 7. 待补充 / 后续

- 个人信息、工作空间页目前为**基础实现**，按本章规范可继续补全（如头像上传、成员管理、工作空间切换）。
- 面包屑 / 页面标题可后续在 Header 中部补充（当前 Header 仅含账号区）。
- 账号下拉可扩展「切换工作空间」「个人设置」等入口。
- **模型 Provider 配置页**已升级为多命名配置集：顶部「配置集切换条」支持新建 / 切换激活 / 删除 / 星标；每套集含 Base URL / API Key（加密、不回显）/ 模型 / 温度 / 上限。该页设计遵循本文 token（暗色、indigo 强调、card/panel 层级）。
- **Agent 编排页**编辑器新增「模型配置集」下拉（绑定到某命名集，留空=跟随工作空间激活集），卡片显示绑定徽标（`Layers` 图标）。选择逻辑：Agent 绑定集 > 工作空间激活集 > `default` 集 > `.env`。
