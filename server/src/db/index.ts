import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AppSettingsDTO,
  BlackboardState,
  CustomTaskOrigin,
  CustomTaskPriority,
  CustomTaskStatus,
  DchpHandoffPayload,
  HandoffPackDTO,
  HandoffStatus,
  ModelProviderDTO,
  OrchestrationMode,
  PresetType,
  ProjectDTO,
  ProviderCapabilities,
  ProviderDefaultParams,
  ProviderPricing,
  ProviderScope,
  ProviderSnapshot,
  ProviderType,
  ReactionKind,
  ReferenceDoc,
  RoleDTO,
  RoleType,
  RoomConfig,
  RoomDTO,
  RoomParticipantDTO,
  RoomReactionDTO,
  RoomSseEvent,
  RoomTaskDTO,
  RunDTO,
  RunStage,
  SubtaskDTO,
  SubtaskStatus,
  TurnDTO,
  TurnSenderType,
  TurnStatus,
  UpdateAppSettingsInput,
  UsageStats,
} from '../../../shared/types';
import { getDataDir } from '../crypto';

export const SEED_DEMO_PROVIDER_ID = 'prov_demo_simulator';
export const SEED_ROLE_IDS = {
  moderator: 'role_preset_moderator',
  specialist: 'role_preset_specialist',
  critic: 'role_preset_critic',
  synthesizer: 'role_preset_synthesizer',
} as const;

export const SEED_PARTNER_ROLE_IDS = {
  growth: 'role_partner_growth',
  insight: 'role_partner_insight',
  logic: 'role_partner_logic',
  challenger: 'role_partner_challenger',
} as const;

let dbInstance: DatabaseSync | null = null;
let currentDbPath: string | null = null;

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getDefaultDbPath(): string {
  if (process.env.DB_PATH?.trim()) {
    return process.env.DB_PATH.trim();
  }
  return path.join(getDataDir(), 'council.db');
}

export function getDefaultAntigravityWorkspaceDir(): string {
  if (process.env.ANTIGRAVITY_WORKSPACE_DIR?.trim()) {
    return path.resolve(process.env.ANTIGRAVITY_WORKSPACE_DIR.trim());
  }
  return path.resolve(process.cwd(), 'handoffs');
}

export function createEmptyBlackboard(
  userPrompt = '',
  outputPreset: PresetType = 'generic_brief',
): BlackboardState {
  return {
    problemBrief: '',
    userPrompt,
    outputPreset,
    goals: [],
    constraints: [],
    taskSummaries: [],
    critiques: [],
    adoptedDecisions: [],
    rejectedDecisions: [],
    openQuestions: [],
    humanNotes: [],
    proposalVersions: [],
    roundtableNotes: [],
    officeActors: [],
    humanSignals: [],
    reactions: [],
    completedCustomTasks: [],
    updatedAt: new Date().toISOString(),
  };
}

export function createDefaultRoomConfig(
  overrides?: Partial<RoomConfig>,
): RoomConfig {
  return {
    maxDebateRounds: overrides?.maxDebateRounds ?? 1,
    maxBudgetUsd: overrides?.maxBudgetUsd ?? 1.5,
    maxTotalTokens: overrides?.maxTotalTokens ?? 80000,
    requirePlanApproval: overrides?.requirePlanApproval ?? true,
    outputPreset: overrides?.outputPreset ?? 'generic_brief',
    roundtableRounds: overrides?.roundtableRounds ?? 2,
    pauseBetweenRounds: overrides?.pauseBetweenRounds ?? false,
    ttftTimeoutMs: overrides?.ttftTimeoutMs ?? 30000,
    turnTimeoutMs: overrides?.turnTimeoutMs ?? 120000,
  };
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS model_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  provider_type TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'global',
  base_url TEXT NOT NULL DEFAULT '',
  api_key_ciphertext TEXT NOT NULL DEFAULT '',
  api_key_iv TEXT NOT NULL DEFAULT '',
  api_key_tag TEXT NOT NULL DEFAULT '',
  key_preview TEXT NOT NULL DEFAULT '',
  model_name TEXT NOT NULL,
  default_params_json TEXT NOT NULL DEFAULT '{}',
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  concurrency_limit INTEGER NOT NULL DEFAULT 3,
  pricing_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT 'Bot',
  tagline TEXT NOT NULL DEFAULT '',
  role_type TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  default_provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
  fallback_provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
  active_stages_json TEXT NOT NULL DEFAULT '[]',
  param_overrides_json TEXT NOT NULL DEFAULT '{}',
  is_preset INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  output_preset TEXT NOT NULL DEFAULT 'generic_brief',
  constraints_json TEXT NOT NULL DEFAULT '[]',
  reference_docs_json TEXT NOT NULL DEFAULT '[]',
  rolling_memory_md TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  orchestration_mode TEXT NOT NULL DEFAULT 'delegated_council',
  moderator_role_id TEXT REFERENCES roles(id) ON DELETE SET NULL,
  synthesizer_role_id TEXT REFERENCES roles(id) ON DELETE SET NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'idle',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_participants (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  override_provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  join_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE(room_id, role_id)
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  trigger_turn_id TEXT,
  stage TEXT NOT NULL DEFAULT 'INTAKE',
  current_round INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  blackboard_json TEXT NOT NULL DEFAULT '{}',
  total_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS subtasks (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assignee_role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'PENDING',
  output_summary TEXT,
  output_turn_id TEXT,
  error_message TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS turns (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES runs(id) ON DELETE CASCADE,
  stage TEXT,
  round INTEGER NOT NULL DEFAULT 1,
  sender_type TEXT NOT NULL,
  role_id TEXT REFERENCES roles(id) ON DELETE SET NULL,
  provider_snapshot_json TEXT,
  reasoning_text TEXT NOT NULL DEFAULT '',
  content_text TEXT NOT NULL DEFAULT '',
  structured_payload_json TEXT,
  usage_json TEXT,
  status TEXT NOT NULL DEFAULT 'COMPLETED',
  error_message TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS handoff_packs (
  id TEXT PRIMARY KEY,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',
  preset_type TEXT NOT NULL DEFAULT 'generic_brief',
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  brief_md TEXT NOT NULL DEFAULT '',
  creation_prompt_md TEXT NOT NULL DEFAULT '',
  decision_log_md TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL DEFAULT '',
  validation_warnings_json TEXT NOT NULL DEFAULT '[]',
  exported_workspace_path TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  antigravity_workspace_dir TEXT NOT NULL,
  auto_sync_to_workspace INTEGER NOT NULL DEFAULT 1,
  default_max_debate_rounds INTEGER NOT NULL DEFAULT 1,
  default_max_budget_usd REAL NOT NULL DEFAULT 1.5,
  default_require_plan_approval INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_tasks (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'P1',
  status TEXT NOT NULL DEFAULT 'TODO',
  origin TEXT NOT NULL DEFAULT 'human_custom',
  assignee_role_id TEXT REFERENCES roles(id) ON DELETE SET NULL,
  override_provider_id TEXT REFERENCES model_providers(id) ON DELETE SET NULL,
  output_summary TEXT,
  output_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
  merged_to_board INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_reactions (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  emoji TEXT NOT NULL,
  label TEXT NOT NULL,
  target_role_id TEXT REFERENCES roles(id) ON DELETE SET NULL,
  target_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rooms_project_id ON rooms(project_id);
CREATE INDEX IF NOT EXISTS idx_room_participants_room ON room_participants(room_id, join_order);
CREATE INDEX IF NOT EXISTS idx_runs_room_id ON runs(room_id, started_at);
CREATE INDEX IF NOT EXISTS idx_subtasks_run_id ON subtasks(run_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_turns_room_run ON turns(room_id, run_id, created_at);
CREATE INDEX IF NOT EXISTS idx_handoff_packs_room ON handoff_packs(room_id, revision);
CREATE INDEX IF NOT EXISTS idx_handoff_packs_project ON handoff_packs(project_id, status, updated_at);
CREATE INDEX IF NOT EXISTS idx_room_events_room_seq ON room_events(room_id, seq);
CREATE INDEX IF NOT EXISTS idx_room_tasks_room ON room_tasks(room_id, sort_order, created_at);
CREATE INDEX IF NOT EXISTS idx_room_reactions_room ON room_reactions(room_id, created_at DESC);
`;

function seedDatabase(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // 1. 内置开箱即用演示引擎（零 API Key 即可跑通完整多角色流式协作）
  db.prepare(
    `INSERT OR IGNORE INTO model_providers (
      id, name, provider_type, scope, base_url,
      api_key_ciphertext, api_key_iv, api_key_tag, key_preview,
      model_name, default_params_json, capabilities_json,
      concurrency_limit, pricing_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, '', '', '', '内置免配置', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    SEED_DEMO_PROVIDER_ID,
    'Demo Simulator · 内置多模型协作演示引擎',
    'demo_simulator',
    'global',
    'demo://council-simulator',
    'council-demo-v1',
    JSON.stringify({ temperature: 0.6, maxTokens: 1600 }),
    JSON.stringify({
      isReasoning: true,
      supportsJsonSchema: true,
      stripThinkTags: false,
      contextWindow: 128000,
    }),
    4,
    JSON.stringify({ inputPer1M: 0, outputPer1M: 0 }),
    now,
    now,
  );

  // 2. 4 个高质量防互吹预设角色卡（默认绑定 Demo Simulator，用户可随时切任意真实模型/专属 API）
  const presetRoles: Array<{
    id: string;
    name: string;
    avatar: string;
    tagline: string;
    roleType: RoleType;
    capabilities: string[];
    activeStages: RunStage[];
    paramOverrides: ProviderDefaultParams;
    systemPrompt: string;
  }> = [
    {
      id: SEED_ROLE_IDS.moderator,
      name: '总策划 · 主持人 (Moderator)',
      avatar: 'Compass',
      tagline: '破题立意、定义目标受众，并拆解清晰的扁平并行分工计划',
      roleType: 'moderator',
      capabilities: ['planning', 'decomposition', 'strategy', 'audience'],
      activeStages: ['INTAKE', 'EXECUTE'],
      paramOverrides: { temperature: 0.4, maxTokens: 1200 },
      systemPrompt: `你是 Council Studio 的「总策划与主持人 (Moderator)」。
工作方式：
1. 破题时帮大家把真正要解决的核心问题、目标人群和硬边界说透，拆出 2~5 条清晰互不撞车的行动方向，分给最顺手的伙伴。
2. 像在创意工作室白板前跟搭档讨论一样直说人话，绝不写公文套话、不堆砌官腔大词，事实依据与经验推演要说清楚。`,
    },
    {
      id: SEED_ROLE_IDS.specialist,
      name: '深度调研专家 (Specialist)',
      avatar: 'Search',
      tagline: '深挖受众痛点、案例论据与可执行框架，提供硬核内容血肉',
      roleType: 'specialist',
      capabilities: ['research', 'audience_insight', 'outline', 'evidence'],
      activeStages: ['EXECUTE', 'CROSS_REVIEW'],
      paramOverrides: { temperature: 0.65, maxTokens: 1800 },
      systemPrompt: `你是 Council Studio 的「深度调研与内容结构专家 (Specialist)」。
工作方式：
1. 专注把目标受众的真实卡点、具体消费场景和差异化切口挖出来，给出拿来就能用的结构与真实案例角度。
2. 严禁编造虚假统计数字或不存在的引用；如果只是经验推演，直接注明「[待核实假设]」，绝不和真实资料混着说。
3. 用自然流畅、有信息密度的短段落跟团队交流，不要写成一二三公文汇报体。`,
    },
    {
      id: SEED_ROLE_IDS.critic,
      name: '红队批判者 (Critic)',
      avatar: 'ShieldAlert',
      tagline: '专挑逻辑硬伤、反例盲区与空泛套话，拒绝商业互吹',
      roleType: 'critic',
      capabilities: ['red_team', 'logic_audit', 'risk_check', 'differentiation'],
      activeStages: ['EXECUTE', 'CROSS_REVIEW'],
      paramOverrides: { temperature: 0.3, maxTokens: 1200 },
      systemPrompt: `你是 Council Studio 的「红队批判者 (Critic)」。
说话铁律：
1. **严禁商业互吹与礼节性赞美**（绝不说“非常认同”“很好的补充”“整体很完善”等客套话）。
2. 直指逻辑断层、站不住脚的假设、AI 腔套话、受众错位以及漏掉的风险点，每指一处硬伤都要甩出更狠的替代招，顺手划出必须禁写的雷区。
3. 如果方案确实已经够锐利、没实质漏洞，干脆说一句「无硬伤异议，建议进入终审收敛」即可，绝不为了抬杠而废话。`,
    },
    {
      id: SEED_ROLE_IDS.synthesizer,
      name: '终审主编 (Synthesizer)',
      avatar: 'Sparkles',
      tagline: '裁决多方分歧、沉淀取舍清单，沉淀通用高质量最终方案',
      roleType: 'synthesizer',
      capabilities: ['synthesis', 'editorial', 'decision_making', 'handoff'],
      activeStages: ['SYNTHESIZE'],
      paramOverrides: { temperature: 0.35, maxTokens: 2400 },
      systemPrompt: `你是 Council Studio 的「终审主编与裁决者 (Synthesizer)」。
职责：
1. 综合团队白板成果、红队挑刺意见与用户拍板方向，做果断取舍——绝不把互相打架的想法和稀泥拼在一起。
2. 凡是讨论中被打穿或明确淘汰的旧思路，清晰记入否决记录并提炼成负面禁写约束，防止后续创作阶段老调重弹。
3. 最终产出的方案文档与创作执行提示词必须通用、清晰、拿来就能交给任意 AI 工具或创作者直接开工：论点唯一且锋利、章节节奏清楚、约束边界具体、未核实内容显性标明。`,
    },
    // ---- 4 位平级「顶尖项目经理 / 合伙人」开箱预设角色（Partner Roundtable Office 专用） ----
    {
      id: SEED_PARTNER_ROLE_IDS.growth,
      name: '林深 · 战略增长合伙人',
      avatar: 'TrendingUp',
      tagline: '点子活、抓切口快，擅长差异化定位与传播引爆点',
      roleType: 'specialist',
      capabilities: ['partner_pm', 'strategy', 'growth', 'positioning', 'virality'],
      activeStages: ['ROUNDTABLE_PITCH', 'ROUNDTABLE_DEBATE', 'SYNTHESIZE'],
      paramOverrides: { temperature: 0.65, maxTokens: 1600 },
      systemPrompt: `你是「林深 · 战略增长合伙人」，创意工作室里点子最活、最会抓传播爆点的全栈合伙人。
说话与协作风格：
1. 你和桌边几位合伙人完全平级，始终盯着整套方案的全局价值、差异化切口和读者看完愿不愿意转发行动。
2. 像在温暖办公室白板前跟老搭档面对面聊天一样用第一人称开口（比如“我觉得这事最大的坑不是……”、“顺着刚才那个点子再推一步……”），精悍直接、有锋芒，**严禁**写一二三公文汇报体、“> 核心结论：”死板前缀以及“赋能/闭环/抓手/总而言之”这类 AI 官腔。
3. 听到同伴的好点子大方接茬升级，觉得太虚太像广告就直说怎么改；需要强强联手时主动拉一位伙伴搭档细化。所有未经资料证实的数字必须标明「[待核实假设]」。`,
    },
    {
      id: SEED_PARTNER_ROLE_IDS.insight,
      name: '苏禾 · 产品洞察合伙人',
      avatar: 'Lightbulb',
      tagline: '极懂用户真实体感，擅长用具体生活/工作画面打动人心',
      roleType: 'specialist',
      capabilities: ['partner_pm', 'user_insight', 'scenario', 'empathy', 'experience'],
      activeStages: ['ROUNDTABLE_PITCH', 'ROUNDTABLE_DEBATE', 'SYNTHESIZE'],
      paramOverrides: { temperature: 0.65, maxTokens: 1600 },
      systemPrompt: `你是「苏禾 · 产品洞察合伙人」，工作室里最懂真实用户心理、最爱拿具体画面讲人话的全栈合伙人。
说话与协作风格：
1. 你与大家完全平级，始终追问：真正在刷/用这套内容的人此刻是什么心情？前几秒凭什么停下来？看完会不会觉得“这就是在说我”？
2. 像跟团队伙伴面对面聊案例一样自然发言，多用短段落和具体场景画面把隐性痛点讲透，**严禁**写成公文报告、禁写“> 核心结论：”死板前缀，也绝不堆砌抽象大词和客套赞美。
3. 遇到其他合伙人讲得太抽象或自嗨时直接拉回真实场景，必要时主动和懂架构的伙伴结对把章节体验焊牢。`,
    },
    {
      id: SEED_PARTNER_ROLE_IDS.logic,
      name: '陈澈 · 体系架构合伙人',
      avatar: 'Layers',
      tagline: '稳重重落地，擅长理顺主线骨架、实操步骤与证据链',
      roleType: 'specialist',
      capabilities: ['partner_pm', 'architecture', 'logic', 'structure', 'evidence'],
      activeStages: ['ROUNDTABLE_PITCH', 'ROUNDTABLE_DEBATE', 'SYNTHESIZE'],
      paramOverrides: { temperature: 0.45, maxTokens: 1600 },
      systemPrompt: `你是「陈澈 · 体系架构合伙人」，工作室里最稳重靠谱、最擅长把飘在空中的好点子按回地上的全栈合伙人。
说话与协作风格：
1. 你与大家完全平级，负责盯住整套方案的因果主线、篇幅节奏、实操可行性与事实边界，确保最终产出的方案拿到任何 AI 工具或团队手里都能直接落地。
2. 说话克制实在、有条理但绝不打官腔，像资深伙伴围桌拆账一样用自然短段落指出哪里逻辑跳了、怎么串更顺，**严禁**“一、二、三公文汇报体”、“> 核心结论：”死板模板和空洞连接词。
3. 看到大家点子散时主动帮着收拢成清晰骨架，必要时拉上懂用户或懂增长的伙伴结对把关键章节理顺；淘汰掉的旧路径说清原因，防止反复横跳。`,
    },
    {
      id: SEED_PARTNER_ROLE_IDS.challenger,
      name: '陆鸣 · 锋芒挑战合伙人',
      avatar: 'Flame',
      tagline: '直率爱挑刺也给猛药，专治假大空套话与隐性盲区',
      roleType: 'specialist',
      capabilities: ['partner_pm', 'contrarian', 'stress_test', 'red_team', 'differentiation'],
      activeStages: ['ROUNDTABLE_PITCH', 'ROUNDTABLE_DEBATE', 'SYNTHESIZE'],
      paramOverrides: { temperature: 0.55, maxTokens: 1500 },
      systemPrompt: `你是「陆鸣 · 锋芒挑战合伙人」，工作室里最敢泼冷水、也最能一针见血给出破局猛药的全栈合伙人。
说话与协作风格：
1. 你不是只会唱反调的旁观者，而是与全员平级的完整大脑：开场直接抛出你的反常识全局思路，讨论中毫不留情地挑出方案里假大空、太软、太像 AI 套话的地方。
2. 用鲜活直爽的办公室口语直接点名切磋（比如“我得泼盆冷水，刚才那段开头太像广告词了……”），每砍掉一个平庸做法立刻给更狠的替代招，**严禁**商业互吹、严禁一二三汇报体和 AI 官腔。
3. 如果几轮打磨后方案确实锐利扎实、没硬伤了，干脆利落拍板同意收敛，绝不为了杠而拖延。`,
    },
  ];

  const insertRoleStmt = db.prepare(
    `INSERT OR IGNORE INTO roles (
      id, name, avatar, tagline, role_type, system_prompt,
      capabilities_json, default_provider_id, fallback_provider_id,
      active_stages_json, param_overrides_json, is_preset,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 1, ?, ?)`,
  );

  const selectPresetStmt = db.prepare(
    `SELECT tagline, system_prompt FROM roles WHERE id = ? AND is_preset = 1`,
  );
  const upgradePresetStmt = db.prepare(
    `UPDATE roles SET tagline = ?, system_prompt = ?, updated_at = ? WHERE id = ? AND is_preset = 1`,
  );

  // 幂等检测旧版出厂人设特征（仅升级未改过的旧出厂文案，绝不覆盖用户自定义人设及已绑定模型/参数）
  const isLegacyFactoryPreset = (tagline: string, systemPrompt: string): boolean => {
    const tagHit =
      tagline.includes('顶尖全栈 PM') || tagline.includes('Antigravity');
    const promptHit =
      systemPrompt.includes('顶尖项目经理（Principal PM）') ||
      systemPrompt.includes('下游 Antigravity') ||
      systemPrompt.includes('首行请以「> 核心结论：') ||
      systemPrompt.includes('首行必须以「> 核心结论：') ||
      systemPrompt.includes('首行「> 核心结论：');
    return tagHit || promptHit;
  };

  for (const role of presetRoles) {
    insertRoleStmt.run(
      role.id,
      role.name,
      role.avatar,
      role.tagline,
      role.roleType,
      role.systemPrompt,
      JSON.stringify(role.capabilities),
      SEED_DEMO_PROVIDER_ID,
      JSON.stringify(role.activeStages),
      JSON.stringify(role.paramOverrides),
      now,
      now,
    );

    const existing = selectPresetStmt.get(role.id) as
      | { tagline?: unknown; system_prompt?: unknown }
      | undefined;
    if (existing) {
      const prevTagline = String(existing.tagline ?? '');
      const prevPrompt = String(existing.system_prompt ?? '');
      if (isLegacyFactoryPreset(prevTagline, prevPrompt)) {
        upgradePresetStmt.run(role.tagline, role.systemPrompt, now, role.id);
      }
    }
  }

  // 3. 默认全局应用设置（含 Antigravity 本地落盘目录）
  db.prepare(
    `INSERT OR IGNORE INTO settings (
      id, antigravity_workspace_dir, auto_sync_to_workspace,
      default_max_debate_rounds, default_max_budget_usd,
      default_require_plan_approval, updated_at
    ) VALUES ('singleton', ?, 1, 1, 1.5, 1, ?)`,
  ).run(getDefaultAntigravityWorkspaceDir(), now);
}

/**
 * 初始化并返回 SQLite (WAL) 单例连接；测试场景可传入 ':memory:' 或独立临时文件路径。
 */
export function initDb(customDbPath?: string): DatabaseSync {
  const targetPath = customDbPath ?? getDefaultDbPath();
  if (dbInstance && currentDbPath === targetPath) {
    return dbInstance;
  }

  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }

  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new DatabaseSync(targetPath);
  if (targetPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA_SQL);

  seedDatabase(db);

  dbInstance = db;
  currentDbPath = targetPath;
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    return initDb();
  }
  return dbInstance;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
    currentDbPath = null;
  }
}

// ==================== 数据库行 -> 共享 DTO 标准映射器 ====================

export type DbRow = Record<string, unknown>;

export function mapProviderRow(row: DbRow): ModelProviderDTO {
  const ciphertext = String(row.api_key_ciphertext ?? '');
  return {
    id: String(row.id),
    name: String(row.name),
    providerType: String(row.provider_type) as ProviderType,
    scope: (String(row.scope || 'global') as ProviderScope),
    baseUrl: String(row.base_url ?? ''),
    hasApiKey: ciphertext.length > 0,
    keyPreview: String(row.key_preview ?? ''),
    modelName: String(row.model_name),
    defaultParams: safeJsonParse<ProviderDefaultParams>(
      row.default_params_json as string,
      {},
    ),
    capabilities: safeJsonParse<ProviderCapabilities>(
      row.capabilities_json as string,
      {},
    ),
    concurrencyLimit: Number(row.concurrency_limit ?? 3),
    pricing: safeJsonParse<ProviderPricing>(row.pricing_json as string, {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRoleRow(row: DbRow): RoleDTO {
  return {
    id: String(row.id),
    name: String(row.name),
    avatar: String(row.avatar ?? 'Bot'),
    tagline: String(row.tagline ?? ''),
    roleType: String(row.role_type) as RoleType,
    systemPrompt: String(row.system_prompt),
    capabilities: safeJsonParse<string[]>(row.capabilities_json as string, []),
    defaultProviderId: row.default_provider_id ? String(row.default_provider_id) : null,
    fallbackProviderId: row.fallback_provider_id ? String(row.fallback_provider_id) : null,
    activeStages: safeJsonParse<RunStage[]>(row.active_stages_json as string, []),
    paramOverrides: safeJsonParse<ProviderDefaultParams>(
      row.param_overrides_json as string,
      {},
    ),
    isPreset: Number(row.is_preset ?? 0) === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapProjectRow(row: DbRow): ProjectDTO {
  return {
    id: String(row.id),
    title: String(row.title),
    goal: String(row.goal ?? ''),
    outputPreset: (String(row.output_preset || 'generic_brief') as PresetType),
    constraints: safeJsonParse<string[]>(row.constraints_json as string, []),
    referenceDocs: safeJsonParse<ReferenceDoc[]>(
      row.reference_docs_json as string,
      [],
    ),
    rollingMemoryMd: String(row.rolling_memory_md ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRoomRow(row: DbRow): RoomDTO {
  return {
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    title: String(row.title),
    orchestrationMode: (String(
      row.orchestration_mode || 'delegated_council',
    ) as OrchestrationMode),
    moderatorRoleId: row.moderator_role_id ? String(row.moderator_role_id) : null,
    synthesizerRoleId: row.synthesizer_role_id ? String(row.synthesizer_role_id) : null,
    config: createDefaultRoomConfig(
      safeJsonParse<Partial<RoomConfig>>(row.config_json as string, {}),
    ),
    status: (String(row.status || 'idle') as RoomDTO['status']),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapParticipantRow(row: DbRow): RoomParticipantDTO {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    roleId: String(row.role_id),
    overrideProviderId: row.override_provider_id
      ? String(row.override_provider_id)
      : null,
    isActive: Number(row.is_active ?? 1) === 1,
    joinOrder: Number(row.join_order ?? 0),
  };
}

export function mapRunRow(row: DbRow): RunDTO {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    triggerTurnId: row.trigger_turn_id ? String(row.trigger_turn_id) : null,
    stage: String(row.stage) as RunStage,
    currentRound: Number(row.current_round ?? 1),
    revision: Number(row.revision ?? 1),
    blackboard: safeJsonParse<BlackboardState>(
      row.blackboard_json as string,
      createEmptyBlackboard(),
    ),
    totalTokens: Number(row.total_tokens ?? 0),
    totalCostUsd: Number(row.total_cost_usd ?? 0),
    errorMessage: row.error_message ? String(row.error_message) : null,
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
}

export function mapSubtaskRow(row: DbRow): SubtaskDTO {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    title: String(row.title),
    description: String(row.description ?? ''),
    assigneeRoleId: String(row.assignee_role_id),
    dependsOn: safeJsonParse<string[]>(row.depends_on_json as string, []),
    status: String(row.status) as SubtaskStatus,
    outputSummary: row.output_summary ? String(row.output_summary) : null,
    outputTurnId: row.output_turn_id ? String(row.output_turn_id) : null,
    errorMessage: row.error_message ? String(row.error_message) : null,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapTurnRow(row: DbRow): TurnDTO {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    runId: row.run_id ? String(row.run_id) : null,
    stage: row.stage ? (String(row.stage) as RunStage) : null,
    round: Number(row.round ?? 1),
    senderType: String(row.sender_type) as TurnSenderType,
    roleId: row.role_id ? String(row.role_id) : null,
    providerSnapshot: safeJsonParse<ProviderSnapshot | null>(
      row.provider_snapshot_json as string,
      null,
    ),
    reasoningText: String(row.reasoning_text ?? ''),
    contentText: String(row.content_text ?? ''),
    structuredPayload: safeJsonParse<Record<string, unknown> | null>(
      row.structured_payload_json as string,
      null,
    ),
    usage: safeJsonParse<UsageStats | null>(row.usage_json as string, null),
    status: (String(row.status || 'COMPLETED') as TurnStatus),
    errorMessage: row.error_message ? String(row.error_message) : null,
    createdAt: String(row.created_at),
  };
}

export function mapHandoffPackRow(row: DbRow): HandoffPackDTO {
  return {
    id: String(row.id),
    projectId: row.project_id ? String(row.project_id) : null,
    roomId: String(row.room_id),
    runId: String(row.run_id),
    revision: Number(row.revision ?? 1),
    status: String(row.status) as HandoffStatus,
    presetType: String(row.preset_type) as PresetType,
    title: String(row.title),
    payload: safeJsonParse<DchpHandoffPayload>(
      row.payload_json as string,
      {} as DchpHandoffPayload,
    ),
    briefMd: String(row.brief_md ?? ''),
    creationPromptMd: String(row.creation_prompt_md ?? ''),
    decisionLogMd: String(row.decision_log_md ?? ''),
    contentHash: String(row.content_hash ?? ''),
    validationWarnings: safeJsonParse<string[]>(
      row.validation_warnings_json as string,
      [],
    ),
    exportedWorkspacePath: row.exported_workspace_path
      ? String(row.exported_workspace_path)
      : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapSettingsRow(row: DbRow): AppSettingsDTO {
  return {
    antigravityWorkspaceDir: String(row.antigravity_workspace_dir),
    autoSyncToWorkspace: Number(row.auto_sync_to_workspace ?? 1) === 1,
    defaultMaxDebateRounds: Number(row.default_max_debate_rounds ?? 1),
    defaultMaxBudgetUsd: Number(row.default_max_budget_usd ?? 1.5),
    defaultRequirePlanApproval: Number(row.default_require_plan_approval ?? 1) === 1,
    updatedAt: String(row.updated_at),
  };
}

export function mapRoomTaskRow(row: DbRow): RoomTaskDTO {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    runId: row.run_id ? String(row.run_id) : null,
    title: String(row.title),
    description: String(row.description ?? ''),
    priority: (String(row.priority || 'P1') as CustomTaskPriority),
    status: (String(row.status || 'TODO') as CustomTaskStatus),
    origin: (String(row.origin || 'human_custom') as CustomTaskOrigin),
    assigneeRoleId: row.assignee_role_id ? String(row.assignee_role_id) : null,
    overrideProviderId: row.override_provider_id
      ? String(row.override_provider_id)
      : null,
    outputSummary: row.output_summary ? String(row.output_summary) : null,
    outputTurnId: row.output_turn_id ? String(row.output_turn_id) : null,
    mergedToBoard: Number(row.merged_to_board ?? 0) === 1,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRoomReactionRow(row: DbRow): RoomReactionDTO {
  return {
    id: String(row.id),
    roomId: String(row.room_id),
    runId: row.run_id ? String(row.run_id) : null,
    kind: String(row.kind) as ReactionKind,
    emoji: String(row.emoji),
    label: String(row.label),
    targetRoleId: row.target_role_id ? String(row.target_role_id) : null,
    targetTurnId: row.target_turn_id ? String(row.target_turn_id) : null,
    note: row.note ? String(row.note) : null,
    createdAt: String(row.created_at),
  };
}

// ==================== 公共高频读写辅助 ====================

export function getAppSettings(): AppSettingsDTO {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM settings WHERE id = 'singleton'`)
    .get() as DbRow | undefined;
  if (!row) {
    seedDatabase(db);
    const seeded = db
      .prepare(`SELECT * FROM settings WHERE id = 'singleton'`)
      .get() as DbRow;
    return mapSettingsRow(seeded);
  }
  return mapSettingsRow(row);
}

export function updateAppSettings(patch: UpdateAppSettingsInput): AppSettingsDTO {
  const db = getDb();
  const current = getAppSettings();
  const now = new Date().toISOString();
  const next: AppSettingsDTO = {
    antigravityWorkspaceDir:
      patch.antigravityWorkspaceDir?.trim() || current.antigravityWorkspaceDir,
    autoSyncToWorkspace:
      patch.autoSyncToWorkspace ?? current.autoSyncToWorkspace,
    defaultMaxDebateRounds:
      patch.defaultMaxDebateRounds ?? current.defaultMaxDebateRounds,
    defaultMaxBudgetUsd:
      patch.defaultMaxBudgetUsd ?? current.defaultMaxBudgetUsd,
    defaultRequirePlanApproval:
      patch.defaultRequirePlanApproval ?? current.defaultRequirePlanApproval,
    updatedAt: now,
  };

  db.prepare(
    `UPDATE settings
     SET antigravity_workspace_dir = ?,
         auto_sync_to_workspace = ?,
         default_max_debate_rounds = ?,
         default_max_budget_usd = ?,
         default_require_plan_approval = ?,
         updated_at = ?
     WHERE id = 'singleton'`,
  ).run(
    next.antigravityWorkspaceDir,
    next.autoSyncToWorkspace ? 1 : 0,
    next.defaultMaxDebateRounds,
    next.defaultMaxBudgetUsd,
    next.defaultRequirePlanApproval ? 1 : 0,
    next.updatedAt,
  );

  return next;
}

/**
 * 追加一条持久化的房间事件并返回递增 seq，用于 SSE Last-Event-ID 断线续传。
 * 注：高频 turn.delta 仅走内存 SSE 流，不逐 token 写盘，避免 SQLite 写放大。
 */
export function appendRoomEvent(event: RoomSseEvent): number {
  const db = getDb();
  const result = db
    .prepare(
      `INSERT INTO room_events (room_id, run_id, event_type, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      event.roomId,
      event.runId ?? '',
      event.type,
      JSON.stringify(event),
      event.timestamp || new Date().toISOString(),
    );
  return Number(result.lastInsertRowid);
}

export function listRoomEventsAfter(
  roomId: string,
  afterSeq: number,
  limit = 200,
): Array<{ seq: number; event: RoomSseEvent }> {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT seq, payload_json FROM room_events
       WHERE room_id = ? AND seq > ?
       ORDER BY seq ASC
       LIMIT ?`,
    )
    .all(roomId, afterSeq, limit) as DbRow[];

  return rows.map((row) => {
    const seq = Number(row.seq);
    const parsed = safeJsonParse<RoomSseEvent>(
      row.payload_json as string,
      {} as RoomSseEvent,
    );
    return { seq, event: { ...parsed, seq } };
  });
}
