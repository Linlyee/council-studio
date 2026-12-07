import type {
  ProviderType,
  RoleDTO,
  RoleType,
  RoundtableStance,
  RunStage,
  SubtaskStatus,
} from '@shared/types';

/** 建筑色谱：克制、低饱和、高辨识的角色身份配色 */
export interface RolePalette {
  bg: string;
  text: string;
  border: string;
  dot: string;
  accentHex: string;
  ring: string;
}

export const ROLE_PALETTES: Record<RoleType, RolePalette> = {
  moderator: {
    bg: 'bg-blue-50/90',
    text: 'text-blue-700',
    border: 'border-blue-200/80',
    dot: 'bg-blue-600',
    accentHex: '#2563EB',
    ring: 'ring-blue-500/20',
  },
  specialist: {
    bg: 'bg-teal-50/90',
    text: 'text-teal-700',
    border: 'border-teal-200/80',
    dot: 'bg-teal-600',
    accentHex: '#0D9488',
    ring: 'ring-teal-500/20',
  },
  critic: {
    bg: 'bg-amber-50/90',
    text: 'text-amber-800',
    border: 'border-amber-200/90',
    dot: 'bg-amber-600',
    accentHex: '#D97706',
    ring: 'ring-amber-500/20',
  },
  synthesizer: {
    bg: 'bg-indigo-50/90',
    text: 'text-indigo-700',
    border: 'border-indigo-200/80',
    dot: 'bg-indigo-600',
    accentHex: '#4F46E5',
    ring: 'ring-indigo-500/20',
  },
};

export function getRolePalette(roleType?: RoleType | null): RolePalette {
  if (!roleType || !(roleType in ROLE_PALETTES)) {
    return ROLE_PALETTES.specialist;
  }
  return ROLE_PALETTES[roleType];
}

/** 顶尖合伙人识别与专属建筑色板（让平级 PM 在圆桌办公室中一眼可区分） */
export function isPartnerPmRole(role?: Pick<RoleDTO, 'capabilities'> | null): boolean {
  return Boolean(role?.capabilities?.includes('partner_pm'));
}

const PARTNER_RING_PALETTES: RolePalette[] = [
  ROLE_PALETTES.moderator,   // 深钴蓝 #2563EB（战略增长）
  ROLE_PALETTES.specialist,  // 松石青 #0D9488（产品洞察）
  ROLE_PALETTES.synthesizer, // 石板靛 #4F46E5（体系架构）
  ROLE_PALETTES.critic,      // 暖琥珀 #D97706（锋芒挑战）
];

export function getPartnerPalette(roleId: string, index = 0): RolePalette {
  if (roleId === 'role_partner_growth') return PARTNER_RING_PALETTES[0];
  if (roleId === 'role_partner_insight') return PARTNER_RING_PALETTES[1];
  if (roleId === 'role_partner_logic') return PARTNER_RING_PALETTES[2];
  if (roleId === 'role_partner_challenger') return PARTNER_RING_PALETTES[3];
  return PARTNER_RING_PALETTES[Math.abs(index) % PARTNER_RING_PALETTES.length];
}

export const ROUNDTABLE_STANCE_STYLE: Record<
  RoundtableStance,
  {
    badgeClass: string;
    strokeHex: string;
    softBgHex: string;
    dotClass: string;
  }
> = {
  propose: {
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
    strokeHex: '#2563EB',
    softBgHex: 'rgba(37, 99, 235, 0.08)',
    dotClass: 'bg-blue-600',
  },
  build_on: {
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
    strokeHex: '#0284C7',
    softBgHex: 'rgba(2, 132, 199, 0.08)',
    dotClass: 'bg-sky-500',
  },
  challenge: {
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/90',
    strokeHex: '#F59E0B',
    softBgHex: 'rgba(245, 158, 11, 0.1)',
    dotClass: 'bg-amber-500',
  },
  align: {
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    strokeHex: '#059669',
    softBgHex: 'rgba(5, 150, 105, 0.09)',
    dotClass: 'bg-emerald-500',
  },
  coordinate: {
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
    strokeHex: '#4F46E5',
    softBgHex: 'rgba(79, 70, 229, 0.09)',
    dotClass: 'bg-indigo-600',
  },
};

export const PROVIDER_TYPE_META: Record<
  ProviderType,
  { label: string; enLabel: string; badgeClass: string; defaultBaseUrl: string; sampleModel: string }
> = {
  demo_simulator: {
    label: '内置演示引擎',
    enLabel: 'Demo Simulator',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
    defaultBaseUrl: 'demo://local-simulator',
    sampleModel: 'council-demo-v1',
  },
  openai_compatible: {
    label: 'OpenAI 兼容协议',
    enLabel: 'OpenAI-Compatible',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200/90',
    defaultBaseUrl: 'https://api.openai.com/v1',
    sampleModel: 'gpt-4o',
  },
  anthropic: {
    label: 'Anthropic Claude',
    enLabel: 'Anthropic',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
    defaultBaseUrl: 'https://api.anthropic.com',
    sampleModel: 'claude-3-7-sonnet-latest',
  },
  gemini: {
    label: 'Google Gemini',
    enLabel: 'Gemini',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    sampleModel: 'gemini-2.5-pro',
  },
};

export const SUBTASK_STATUS_META: Record<
  SubtaskStatus,
  { label: string; enLabel: string; pillClass: string; dotClass: string }
> = {
  PENDING: {
    label: '待启动',
    enLabel: 'Pending',
    pillClass: 'bg-slate-100 text-slate-600 border-slate-200/80',
    dotClass: 'bg-slate-400',
  },
  RUNNING: {
    label: '并行思考中',
    enLabel: 'Running',
    pillClass: 'bg-sky-50 text-sky-700 border-sky-200/90',
    dotClass: 'bg-sky-500 animate-pulse',
  },
  DONE: {
    label: '已交付',
    enLabel: 'Done',
    pillClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    dotClass: 'bg-emerald-500',
  },
  TIMED_OUT: {
    label: '响应超时',
    enLabel: 'Timed Out',
    pillClass: 'bg-amber-50 text-amber-800 border-amber-200/90',
    dotClass: 'bg-amber-500',
  },
  FAILED: {
    label: '执行失败',
    enLabel: 'Failed',
    pillClass: 'bg-rose-50 text-rose-700 border-rose-200/80',
    dotClass: 'bg-rose-500',
  },
  SKIPPED: {
    label: '已跳过',
    enLabel: 'Skipped',
    pillClass: 'bg-slate-100 text-slate-500 border-slate-200/70',
    dotClass: 'bg-slate-300',
  },
  ABORTED: {
    label: '已中止',
    enLabel: 'Aborted',
    pillClass: 'bg-slate-100 text-slate-500 border-slate-200/70',
    dotClass: 'bg-slate-400',
  },
};

export function getStanceBadge(
  stage: RunStage | null,
  roleType: RoleType | null | undefined,
): { label: string; className: string } {
  if (stage === 'INTAKE' || stage === 'PLAN_REVIEW') {
    return {
      label: '破题分工',
      className: 'bg-blue-50 text-blue-700 border-blue-200/80',
    };
  }
  if (stage === 'CROSS_REVIEW' || roleType === 'critic') {
    return {
      label: '红队质疑',
      className: 'bg-amber-50 text-amber-800 border-amber-200/90',
    };
  }
  if (stage === 'SYNTHESIZE' || stage === 'FINALIZED' || roleType === 'synthesizer') {
    return {
      label: '终审裁决',
      className: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    };
  }
  return {
    label: '专项提案',
    className: 'bg-teal-50 text-teal-700 border-teal-200/80',
  };
}

/**
 * 提炼 TL;DR 结论前置摘要：
 * 1) 优先匹配 Worker 约定的 `> 核心结论：...` 或 `核心结论：...`
 * 2) 无痛降级截取清洗后的首段前 125 字，绝不因为弱模型未遵循格式而崩溃
 */
export function extractTldr(content: string): {
  summary: string;
  isLong: boolean;
} {
  const trimmed = (content || '').trim();
  if (!trimmed) {
    return { summary: '', isLong: false };
  }

  const lines = trimmed.split(/\r?\n/);
  for (const rawLine of lines.slice(0, 6)) {
    const line = rawLine.trim();
    const match = line.match(/^(?:>\s*)?(?:\*\*)?(?:核心结论|结论摘要|TL;DR|Summary)\s*[:：]\s*(.+?)(?:\*\*)?$/i);
    if (match && match[1]) {
      const cleaned = match[1].replace(/\*\*/g, '').trim();
      return {
        summary: cleaned.length > 160 ? `${cleaned.slice(0, 160)}…` : cleaned,
        isLong: trimmed.length > 220 || lines.length > 6,
      };
    }
  }

  const plain = trimmed
    .replace(/```[\s\S]*?```/g, '[代码块]')
    .replace(/^#+\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  const summary = plain.length > 125 ? `${plain.slice(0, 125)}…` : plain;
  return {
    summary,
    isLong: trimmed.length > 220 || lines.length > 6,
  };
}

export function formatTokens(n: number | null | undefined): string {
  const val = Number(n ?? 0);
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1000) return `${(val / 1000).toFixed(1)}K`;
  return String(Math.round(val));
}

export function formatUsd(amount: number | null | undefined): string {
  const val = Number(amount ?? 0);
  if (!Number.isFinite(val) || val <= 0) return '$0.00';
  if (val < 0.01) return `$${val.toFixed(4)}`;
  return `$${val.toFixed(3)}`;
}

export function formatLatency(ms: number | null | undefined): string {
  const val = Number(ms ?? 0);
  if (!Number.isFinite(val) || val <= 0) return '--';
  if (val < 1000) return `${Math.round(val)}ms`;
  return `${(val / 1000).toFixed(1)}s`;
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 15) return '刚刚';
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function isRunActive(stage?: RunStage | null): boolean {
  if (!stage) return false;
  return (
    stage === 'INTAKE' ||
    stage === 'PLAN_REVIEW' ||
    stage === 'ROUNDTABLE_PITCH' ||
    stage === 'EXECUTE' ||
    stage === 'ROUNDTABLE_DEBATE' ||
    stage === 'CROSS_REVIEW' ||
    stage === 'SYNTHESIZE'
  );
}

/** 严格解析有限数值，正确保留合法的 0（避免 `Number(x) || fallback` 吞掉 0） */
export function parseFiniteNumber(
  raw: string | number | null | undefined,
  fallback: number,
  options?: { min?: number; max?: number },
): number {
  if (raw === null || raw === undefined) return fallback;
  const str = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!str) return fallback;
  const num = Number(str);
  if (!Number.isFinite(num)) return fallback;
  let result = num;
  if (options?.min !== undefined && result < options.min) result = options.min;
  if (options?.max !== undefined && result > options.max) result = options.max;
  return result;
}

/** 精简紧凑模型名展示（完整名通过原生 title 悬浮透出，避免卡片被冗长字符串撑断） */
export function formatCompactModelName(modelName: string | null | undefined): string {
  const raw = (modelName || 'default').trim();
  const base = raw.includes('/') ? raw.split('/').pop() || raw : raw;
  if (base === 'council-demo-v1') return 'demo-v1';
  if (base.startsWith('claude-3-7-sonnet')) return 'claude-3.7';
  if (base.startsWith('claude-3-5-sonnet')) return 'claude-3.5';
  if (base === 'deepseek-reasoner') return 'deepseek-r1';
  if (base === 'deepseek-chat') return 'deepseek-v3';
  if (base.length <= 16) return base;
  return `${base.slice(0, 14)}…`;
}

/** 精简紧凑 Provider 名称（去除括号与长副标题，保留品牌辨识） */
export function formatCompactProviderLabel(
  providerName: string | null | undefined,
  modelName: string | null | undefined,
): string {
  const compactModel = formatCompactModelName(modelName);
  const rawName = (providerName || '').trim();
  if (!rawName) return compactModel;
  const shortBrand = rawName.split(/[·\-—(（]/)[0]?.trim() || rawName;
  const brand = shortBrand.length > 16 ? `${shortBrand.slice(0, 14)}…` : shortBrand;
  return `${brand} · ${compactModel}`;
}
