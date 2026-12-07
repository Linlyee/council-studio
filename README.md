# Council Studio · 智策工作室 (Warm 3D Living Studio)

> 一个可视化、可交互的多模型 / 多角色协同讨论 3D 创意工作室。  
> A visual, interactive multi-model & multi-agent collaborative 3D creative studio.

---

## 核心特性 · Features

- **满屏治愈系 3D 活工作室（Warm 3D Living Studio）**
  - 4 分区阳光创意工作室（左翼电脑工位 / 中央讨论圆桌 / 后墙共享大白板 / 右翼咖啡沙发角），支持 **午后暖阳 / 落日橘光 / 深夜暖灯** 三时光照一键切换。
  - 7 款软萌 Q 版潮玩手办立绘，支持 **1~16 位小人** 同场围桌协作与房间中途随时拉人 / 请人，内置硬性家具禁区与全局最小间距防碰撞排斥算法。
- **亲手拎起拖拽 × 60fps 自主生态模式**
  - 按住任意小人即可拎起并拖放至电脑工位、讨论圆桌、白板或咖啡角触发对应行为，拖到同伴身旁还会触发双人冒泡互动。
  - 开启右上角 **自主生态（Live）** 后，小人们在空闲时也会自动走动、坐电脑旁查资料、聚桌轻聊或去咖啡角歇息（纯前端 60fps 零 Token 消耗）。
- **每个角色独立绑定不同大模型 API**
  - 内置 **Demo Simulator** 零 API Key 开箱体验完整多轮协作；
  - 支持在「团队与模型」或单击小人名片原地热切 **OpenAI / DeepSeek / Anthropic Claude / Google Gemini / OpenRouter / Ollama / 自定义中转 API**，所有密钥均经本地 `AES-256-GCM` 加密落盘。
- **自然人话群聊 × 全功能协作闭环**
  - **随身参考附件**：支持上传 `.md / .txt / .json / .csv` 及代码文件或粘贴参考片段、绑定长期项目背景（经 `<reference_data>` 安全隔离注入）。
  - **灵活讨论偏好**：支持选择方案体裁、协作方式（围桌共创 / 自主分工 / 红蓝对抗）、1~3 轮打磨深度及「每轮完暂停等我插话」。
  - **电影回放 & 互动表情 & 小任务便签**：支持带倍速的讨论实景回放、4 枚暖光互动表情注入信号，以及将自定义任务便签直接拖到 3D 小人身上派活并一键合入白板。
- **通用方案文档：在线编辑、一键定稿与多渠道导出**
  - 支持在「方案文档」窗内直接编辑修订并确认定稿，一键复制通用执行提示词给任意 AI 工具（Claude / Cursor / Antigravity / ChatGPT 等）、下载 Markdown / ZIP、保存到本地目录，并内置可选的 Streamable HTTP **MCP Server (`/mcp`)** 接口。

---

## 技术栈 · Tech Stack

- **Frontend**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Zustand + Lucide Icons
- **Backend**：Node.js 24 (`node:sqlite` 原生 SQLite) + Hono + Zod + SSE 多路复用实时推送 + AES-256-GCM 密钥信封加密
- **Protocol**：内置通用 Markdown / ZIP 导出与 Streamable HTTP MCP 端点（`/mcp`）

---

## 快速启动 · Quick Start

### 环境要求
- **Node.js** `>= 22.13`（推荐 `v24+`，使用原生 `node:sqlite`，Windows 零 C++ 编译依赖）
- **pnpm** `>= 9`

### 安装与运行

```bash
# 1. 安装依赖
pnpm install

# 2. 开发模式（前后端热重载）
pnpm dev

# 3. 生产构建并启动单进程服务（默认 http://127.0.0.1:3001）
pnpm build
pnpm start
```

### 测试与类型检查

```bash
pnpm typecheck
pnpm test
```

---

## 隐私与安全说明 · Privacy & Security

- 本地运行数据（`data/council.db`、主加密密钥 `data/.master.key`）与本地导出目录（`handoffs/`）已全部加入 `.gitignore`，不会被提交至版本库。
- 所有自定义大模型 API Key 在本地采用 `AES-256-GCM` 加密存储，接口响应与日志中绝不回传明文密钥。
