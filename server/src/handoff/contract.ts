/**
 * Handoff & Antigravity MCP Bridge 跨模块对接契约
 *
 * 所有权说明：
 * - 本契约文件由 @architect 在 Stage 1 定义并锁定；
 * - @agent-bridge 在 Stage 2 实现 `server/src/handoff/index.ts`（及其子模块），并导出下方约定的函数；
 * - @architect 在 `server/src/index.ts` 与 `server/src/orchestrator/*` 中直接引用 `server/src/handoff/index.ts` 挂接。
 */
import type { Hono } from 'hono';
import type {
  BlackboardState,
  HandoffPackDTO,
  PresetType,
  ReferenceDoc,
  RoleType,
  SubtaskDTO,
  TurnDTO,
} from '../../../shared/types';

export interface CompileHandoffParticipant {
  roleId: string;
  roleName: string;
  roleType: RoleType;
  modelName: string;
}

/**
 * 编排引擎在 SYNTHESIZE 阶段完成终审后传入 Handoff Compiler 的上下文。
 * 按 #11 红队裁决：pack_id / revision / participants / references / content_hash 由编译器代码确定性组装，
 * 终审 LLM 仅产出精简正文/结构化草案（synthesizerDraft / synthesizerText），降低中小模型 JSON 截断风险。
 */
export interface CompileHandoffInput {
  roomId: string;
  runId: string;
  projectId: string | null;
  roomTitle: string;
  presetType: PresetType;
  blackboard: BlackboardState;
  subtasks: SubtaskDTO[];
  turns: TurnDTO[];
  participants: CompileHandoffParticipant[];
  referenceDocs: ReferenceDoc[];
  /** 终审角色输出的结构化 JSON 草案（可选，若解析失败则由编译器降级从 synthesizerText + blackboard 提取） */
  synthesizerDraft?: Record<string, unknown> | null;
  /** 终审角色原始 Markdown 正文 */
  synthesizerText: string;
  /** 若基于既有包修订，传入上一版本 packId 便于版本号递增与历史状态置 superseded */
  previousPackId?: string | null;
  /** 是否自动按 settings.autoSyncToWorkspace 原子写入 Antigravity 本地目录 */
  autoSyncWorkspace?: boolean;
}

export interface CompileHandoffResult {
  pack: HandoffPackDTO;
  workspacePath: string | null;
  warnings: string[];
}

/**
 * `server/src/handoff/index.ts` 必须导出的 4 个核心入口签名：
 *
 * 1. `compileAndSaveHandoff(input: CompileHandoffInput): Promise<CompileHandoffResult>`
 *    - 校验/修复 DCHP v1.0 载荷 -> 确定性渲染 BRIEF.md / CREATION_PROMPT.md / DECISION_LOG.md
 *    - 计算 SHA-256 content_hash -> 写入 `handoff_packs` 表
 *    - 若开启 autoSyncWorkspace，原子落盘至 `settings.antigravityWorkspaceDir`
 *
 * 2. `syncHandoffToWorkspace(pack: HandoffPackDTO, workspaceDir?: string): Promise<string>`
 *    - 原子写入（写 `.tmp` 后 renameSync）目录 `<workspaceDir>/<YYYYMMDD>-<slug>-v<revision>/`：
 *      - `handoff.json`
 *      - `BRIEF.md`
 *      - `CREATION_PROMPT.md`
 *      - `DECISION_LOG.md`
 *    - 同时更新 `<workspaceDir>/LATEST.md` 与 `<workspaceDir>/LATEST.json` 方便 Antigravity 直接读取最新定稿
 *    - 同步更新 `handoff_packs.exported_workspace_path` 并返回写入目录绝对路径
 *
 * 3. `createHandoffsRouter(): Hono`
 *    - 挂接路径：`/api/handoffs`
 *    - 建议路由：
 *      - `GET /`                       列出交付包（支持 ?projectId=&roomId=&status=）
 *      - `GET /:packId`                获取单个交付包详情（支持 ?view=summary|full|section&sectionId=）
 *      - `POST /:packId/approve`       人工定稿（draft -> approved，并可触发本地落盘）
 *      - `POST /:packId/sync`          手动立即同步到 Antigravity 本地目录（可传 { workspaceDir? }）
 *      - `GET /:packId/zip`            使用 fflate 打包导出 `.zip`（含 4 份标准交付文件）
 *      - `POST /:packId/feedback`      接收创作 Agent / 用户的结构化修订反馈（CreationFeedbackInput）
 *
 * 4. `createMcpRouter(): Hono`
 *    - 挂接路径：`/mcp`（Streamable HTTP JSON-RPC 2.0，专供 Antigravity 等 MCP 客户端直连）
 *    - 核心能力：
 *      - `initialize` / `notifications/initialized` / `ping`
 *      - `tools/list` & `tools/call`：
 *        - `list_handoffs`
 *        - `get_handoff_pack`（支持 view: 'summary' | 'full' | 'section'）
 *        - `get_creation_prompt`
 *        - `validate_draft_against_handoff`
 *        - `submit_creation_feedback`
 *      - `resources/list` & `resources/read`：
 *        - `council://handoffs/latest/brief`
 *        - `council://handoffs/latest/schema`
 *        - `council://handoffs/{packId}/brief`
 *        - `council://handoffs/{packId}/schema`
 *        - `council://handoffs/{packId}/decisions`
 *      - `prompts/list` & `prompts/get`：
 *        - `create_from_handoff`
 */
export interface HandoffBridgeExports {
  compileAndSaveHandoff: (
    input: CompileHandoffInput,
  ) => Promise<CompileHandoffResult>;
  syncHandoffToWorkspace: (
    pack: HandoffPackDTO,
    workspaceDir?: string,
  ) => Promise<string>;
  createHandoffsRouter: () => Hono;
  createMcpRouter: () => Hono;
}
