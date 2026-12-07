/**
 * 下游创作草稿合规校验引擎 & 创作反馈回流处理器
 *
 * 1. validateDraftAgainstHandoff：供 Antigravity MCP 工具调用，扫描草稿是否踩中
 *    hard_constraints / negative_constraints（防否决项复活）/ style_dont / 章节覆盖 / 未核实数据。
 * 2. recordCreationFeedback：记录下游回流反馈并构造面向讨论室的定向修订指令。
 */
import { ulid } from 'ulid';
import type {
  CreationFeedbackInput,
  HandoffPackDTO,
} from '../../../shared/types';
import { getDb } from '../db/index';

export interface DraftViolationItem {
  severity: 'blocker' | 'warning';
  category:
    | 'negative_constraint_violation'
    | 'hard_constraint_violation'
    | 'style_dont_violation'
    | 'section_missing'
    | 'unverified_evidence_risk';
  rule: string;
  matchedTerm?: string;
  excerpt?: string;
  suggestion: string;
}

export interface SectionCoverageItem {
  sectionId: string;
  title: string;
  covered: boolean;
  matchedKeywords: string[];
}

export interface DraftValidationReport {
  packId: string;
  revision: number;
  title: string;
  passed: boolean;
  score: number;
  summary: string;
  stats: {
    charCount: number;
    nonWhitespaceChars: number;
    paragraphCount: number;
  };
  blockerCount: number;
  warningCount: number;
  violations: DraftViolationItem[];
  sectionCoverage: SectionCoverageItem[];
  checklist: string[];
}

export interface RecordedCreationFeedback {
  ok: true;
  feedbackId: string;
  packId: string;
  roomId: string;
  parentRevision: number;
  feedbackType: CreationFeedbackInput['feedbackType'];
  affectedSectionIds: string[];
  message: string;
  suggestedPrompt: string;
  suggestedRevisionPrompt: string;
  recommendedRoles: string[];
  createdAt: string;
}

const GENERIC_STOPWORDS = new Set([
  '不要',
  '禁止',
  '避免',
  '严禁',
  '不得',
  '不能',
  '切忌',
  '采用',
  '使用',
  '写入',
  '出现',
  '提及',
  '包含',
  '方案',
  '观点',
  '角度',
  '内容',
  '原因',
  '风格',
  '套话',
  '空洞',
  '表达',
  '讨论',
  '否决',
  '相关',
  '方式',
  '进行',
  '以及',
  '或者',
  '可以',
  '应该',
  '需要',
  '我们',
  '他们',
  '用户',
  '读者',
]);

const HEDGE_WORDS = [
  '约',
  '大约',
  '估计',
  '可能',
  '推演',
  '推测',
  '参考',
  '待核实',
  '尚未核实',
  '假设',
  '初步判断',
  '据估算',
];

function extractQuotedTerms(text: string): string[] {
  const terms: string[] = [];
  const regex = /[「“"『《]([^「」“”"『』《》]{2,30})[」”"』》]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const term = match[1].trim();
    if (term.length >= 2 && !GENERIC_STOPWORDS.has(term)) {
      terms.push(term);
    }
  }
  return Array.from(new Set(terms));
}

/**
 * 从一条中文/英文短语中提炼可用于关键词匹配的显著词片（高召回且低误报）。
 */
function extractSignificantKeywords(text: string): string[] {
  const quoted = extractQuotedTerms(text);
  // 去掉括号里的原因说明，避免误把“原因”里的解释词当成禁用词
  const withoutReason = text
    .replace(/[（(]原因[:：][^）)]*[）)]/g, '')
    .replace(
      /^(不要采用|禁止写入|严禁出现|禁止提及|不得包含|避免使用|避免|禁止|不要|切忌)[:：\s]*/g,
      '',
    )
    .trim();

  const rawSegments = withoutReason
    .split(/[\s、,，。;；:：/\\|·•\-—()（）【】[\]「」“”"']+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && !GENERIC_STOPWORDS.has(s));

  const keywords: string[] = [...quoted];

  const expandSegment = (seg: string) => {
    // 按常见中文并列连词拆分为独立语义块（如 "制造职场焦虑与被AI替代恐慌" -> "制造职场焦虑", "被AI替代恐慌"）
    const subParts = seg
      .split(/(?:以及|或者|与|和|及|或)/)
      .map((p) =>
        p
          .replace(
            /^(制造|贩卖|渲染|鼓吹|过度|盲目|单纯|堆砌|强调|套用|讨论|使用|采用|进行|被)/,
            '',
          )
          .trim(),
      )
      .filter((p) => p.length >= 2 && !GENERIC_STOPWORDS.has(p));

    for (const part of subParts) {
      if (part.length <= 14) {
        keywords.push(part);
      } else {
        keywords.push(part.slice(0, 6));
        keywords.push(part.slice(-6));
      }
    }
  };

  for (const q of quoted) {
    expandSegment(q);
  }
  for (const seg of rawSegments) {
    if (seg.length <= 16) {
      keywords.push(seg);
    }
    expandSegment(seg);
  }

  return Array.from(new Set(keywords)).filter(
    (k) => k.length >= 2 && !GENERIC_STOPWORDS.has(k),
  );
}

function findMatchExcerpt(draft: string, term: string): string | null {
  const lowerDraft = draft.toLowerCase();
  const lowerTerm = term.toLowerCase();
  const idx = lowerDraft.indexOf(lowerTerm);
  if (idx < 0) return null;
  const start = Math.max(0, idx - 24);
  const end = Math.min(draft.length, idx + term.length + 24);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < draft.length ? '…' : '';
  return `${prefix}${draft.slice(start, end).replace(/\r?\n/g, ' ')}${suffix}`;
}

export function validateDraftAgainstHandoff(
  pack: HandoffPackDTO,
  draftText: string,
): DraftValidationReport {
  const text = draftText.trim();
  const nonWhitespaceChars = text.replace(/\s+/g, '').length;
  const paragraphs = text
    .split(/\r?\n\s*\r?\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const violations: DraftViolationItem[] = [];
  const payload = pack.payload;

  // 1. 否决项复活扫描（negative_constraints + decision_log.rejected）
  const negativeRules: Array<{ rule: string; terms: string[] }> = [];
  for (const nc of payload.style_and_guardrails.negative_constraints) {
    negativeRules.push({ rule: nc, terms: extractSignificantKeywords(nc) });
  }
  for (const rej of payload.decision_log.rejected) {
    if (rej.promote_to_negative_constraint) {
      const terms = extractSignificantKeywords(rej.rejected_option);
      if (terms.length > 0) {
        negativeRules.push({
          rule: `已否决方案「${rej.rejected_option}」（原因：${rej.rejection_reason}）`,
          terms,
        });
      }
    }
  }

  const seenNegativeMatches = new Set<string>();
  for (const entry of negativeRules) {
    for (const term of entry.terms) {
      const excerpt = findMatchExcerpt(text, term);
      if (excerpt) {
        const dedupeKey = `${term.toLowerCase()}`;
        if (!seenNegativeMatches.has(dedupeKey)) {
          seenNegativeMatches.add(dedupeKey);
          violations.push({
            severity: 'blocker',
            category: 'negative_constraint_violation',
            rule: entry.rule,
            matchedTerm: term,
            excerpt,
            suggestion: `草稿疑似复发讨论室已否决的角度「${term}」，请删除或改写为已采纳的主论点方向。`,
          });
        }
        break;
      }
    }
  }

  // 2. 禁用 AI 套话与 style_dont 扫描
  const styleDontRules = payload.style_and_guardrails.style_dont ?? [];
  const seenStyleMatches = new Set<string>();
  for (const rule of styleDontRules) {
    const terms = extractQuotedTerms(rule);
    for (const term of terms) {
      const excerpt = findMatchExcerpt(text, term);
      if (excerpt && !seenStyleMatches.has(term.toLowerCase())) {
        seenStyleMatches.add(term.toLowerCase());
        violations.push({
          severity: 'warning',
          category: 'style_dont_violation',
          rule,
          matchedTerm: term,
          excerpt,
          suggestion: `命中禁用套话/风格词「${term}」，建议替换为更具体、去 AI 腔的自然表达。`,
        });
      }
    }
  }

  // 3. 硬性约束扫描（字数上下限 + 显式禁止/必须包含词）
  for (const hc of payload.style_and_guardrails.hard_constraints) {
    // 3a. 区间字数约束（如 800-1500字、1000~2000 字）
    const rangeMatch = hc.match(/(\d{2,6})\s*[-~～至到]\s*(\d{2,6})\s*字/);
    if (rangeMatch) {
      const minLen = Number(rangeMatch[1]);
      const maxLen = Number(rangeMatch[2]);
      if (nonWhitespaceChars < minLen) {
        violations.push({
          severity: 'blocker',
          category: 'hard_constraint_violation',
          rule: hc,
          suggestion: `当前有效字数 ${nonWhitespaceChars} 字，低于硬约束下限 ${minLen} 字，请充实核心案例或论证细节。`,
        });
      } else if (nonWhitespaceChars > maxLen) {
        violations.push({
          severity: 'blocker',
          category: 'hard_constraint_violation',
          rule: hc,
          suggestion: `当前有效字数 ${nonWhitespaceChars} 字，超出硬约束上限 ${maxLen} 字，请精简冗余表述。`,
        });
      }
    } else {
      // 3b. 单边字数约束（不超过/最多/≤ X字；不少于/至少/≥ X字）
      const maxOnly = hc.match(/(?:不超过|最多|小于|控制在|<=|≤)\s*(\d{2,6})\s*字/);
      if (maxOnly) {
        const maxLen = Number(maxOnly[1]);
        if (nonWhitespaceChars > maxLen) {
          violations.push({
            severity: 'blocker',
            category: 'hard_constraint_violation',
            rule: hc,
            suggestion: `当前有效字数 ${nonWhitespaceChars} 字，超出上限 ${maxLen} 字。`,
          });
        }
      }
      const minOnly = hc.match(/(?:不少于|至少|大于|>=|≥)\s*(\d{2,6})\s*字/);
      if (minOnly) {
        const minLen = Number(minOnly[1]);
        if (nonWhitespaceChars < minLen) {
          violations.push({
            severity: 'blocker',
            category: 'hard_constraint_violation',
            rule: hc,
            suggestion: `当前有效字数 ${nonWhitespaceChars} 字，低于下限 ${minLen} 字。`,
          });
        }
      }
    }

    // 3c. 硬约束中的显式禁用词（禁止/严禁/不得 + 引号词）
    if (/(禁止|严禁|不得|不能|不要|切忌)/.test(hc)) {
      const bannedTerms = extractQuotedTerms(hc);
      for (const term of bannedTerms) {
        const excerpt = findMatchExcerpt(text, term);
        if (excerpt) {
          violations.push({
            severity: 'blocker',
            category: 'hard_constraint_violation',
            rule: hc,
            matchedTerm: term,
            excerpt,
            suggestion: `命中硬性禁词「${term}」，必须立即移除。`,
          });
        }
      }
    }

    // 3d. 硬约束中的显式必含词（必须包含/必须提及/需包含 + 引号词）
    if (/(必须包含|必须提及|需包含|务必包含|必须出现)/.test(hc)) {
      const requiredTerms = extractQuotedTerms(hc);
      for (const term of requiredTerms) {
        if (!findMatchExcerpt(text, term)) {
          violations.push({
            severity: 'blocker',
            category: 'hard_constraint_violation',
            rule: hc,
            matchedTerm: term,
            suggestion: `缺少硬性要求必须包含的关键信息「${term}」。`,
          });
        }
      }
    }
  }

  // 4. 章节覆盖度扫描
  const sectionCoverage: SectionCoverageItem[] = [];
  for (const sec of payload.structure.sections) {
    const candidates = [
      ...extractSignificantKeywords(sec.title),
      ...sec.key_points.flatMap((kp) => extractSignificantKeywords(kp).slice(0, 2)),
    ];
    const uniqueCandidates = Array.from(new Set(candidates)).slice(0, 8);
    const matched = uniqueCandidates.filter((kw) => findMatchExcerpt(text, kw) !== null);
    const covered = uniqueCandidates.length === 0 || matched.length > 0;

    sectionCoverage.push({
      sectionId: sec.section_id,
      title: sec.title,
      covered,
      matchedKeywords: matched,
    });

    if (!covered) {
      violations.push({
        severity: 'warning',
        category: 'section_missing',
        rule: `章节 [${sec.section_id}] ${sec.title}`,
        suggestion: `草稿未检测到章节「${sec.title}」的明显覆盖信号，请确认是否遗漏目标：${sec.goal}`,
      });
    }
  }

  // 5. 未核实参考素材直接断言检查
  const hasAnyHedge = HEDGE_WORDS.some((w) => text.includes(w));
  for (const ref of payload.references) {
    if (ref.credibility !== 'unverified_needs_check') continue;
    const refTerms = extractSignificantKeywords(ref.title);
    const hitTerm = refTerms.find((t) => findMatchExcerpt(text, t) !== null);
    if (hitTerm && !hasAnyHedge) {
      violations.push({
        severity: 'warning',
        category: 'unverified_evidence_risk',
        rule: `未核实素材 [${ref.ref_id}] ${ref.title}`,
        matchedTerm: hitTerm,
        excerpt: findMatchExcerpt(text, hitTerm) ?? undefined,
        suggestion: `引用了可信度为 unverified_needs_check 的素材「${ref.title}」，但全文未见限定表述（如“据推测/待核实/参考”），请补加限定词或核实真实来源。`,
      });
    }
  }

  const blockerCount = violations.filter((v) => v.severity === 'blocker').length;
  const warningCount = violations.filter((v) => v.severity === 'warning').length;
  const score = Math.max(0, 100 - blockerCount * 25 - warningCount * 8);
  const passed = blockerCount === 0 && score >= 70;

  const summary = passed
    ? warningCount === 0
      ? `校验通过（${score}/100）：草稿完全遵守硬约束、未触发否决项复活，且覆盖全部大纲章节。`
      : `基本通过（${score}/100）：无阻塞级红线违规，存在 ${warningCount} 项优化建议。`
    : `未通过校验（${score}/100）：检出 ${blockerCount} 项阻塞级违规与 ${warningCount} 项警告，请先修正后再发布。`;

  return {
    packId: pack.id,
    revision: pack.revision,
    title: pack.title,
    passed,
    score,
    summary,
    stats: {
      charCount: text.length,
      nonWhitespaceChars,
      paragraphCount: paragraphs.length,
    },
    blockerCount,
    warningCount,
    violations,
    sectionCoverage,
    checklist: payload.handoff_directives?.execution_checklist ?? [],
  };
}

// ==================== 创作反馈回流处理 ====================

const FEEDBACK_TYPE_META: Record<
  CreationFeedbackInput['feedbackType'],
  { label: string; recommendedRoles: string[] }
> = {
  missing_evidence: {
    label: '缺少真实素材/论据',
    recommendedRoles: ['深度调研专家 (Specialist)', '总策划 · 主持人 (Moderator)'],
  },
  logic_gap: {
    label: '论证逻辑断层',
    recommendedRoles: ['红队批判者 (Critic)', '深度调研专家 (Specialist)'],
  },
  constraint_conflict: {
    label: '硬约束/受众目标冲突',
    recommendedRoles: ['总策划 · 主持人 (Moderator)', '终审主编 (Synthesizer)'],
  },
  style_mismatch: {
    label: '语气风格与场景不匹配',
    recommendedRoles: ['终审主编 (Synthesizer)', '红队批判者 (Critic)'],
  },
  draft_review_request: {
    label: '请求讨论组复审创作初稿',
    recommendedRoles: ['红队批判者 (Critic)', '终审主编 (Synthesizer)'],
  },
};

export function recordCreationFeedback(
  pack: HandoffPackDTO,
  input: CreationFeedbackInput,
): RecordedCreationFeedback {
  const feedbackId = `fb_${ulid()}`;
  const now = new Date().toISOString();
  const meta = FEEDBACK_TYPE_META[input.feedbackType];
  const affectedIds = (input.affectedSectionIds ?? []).filter((s) => s.trim().length > 0);

  const sectionLabels = affectedIds.map((id) => {
    const found = pack.payload.structure.sections.find((s) => s.section_id === id);
    return found ? `${id} (${found.title})` : id;
  });

  const promptLines: string[] = [
    `【基于交付包 ${pack.id} (v${pack.revision}) 的增量修订请求】`,
    `- 反馈类型：${meta.label} (\`${input.feedbackType}\`)`,
    `- 建议优先参与角色：${meta.recommendedRoles.join('、')}`,
    sectionLabels.length > 0
      ? `- 受影响章节：${sectionLabels.join('；')}（请仅针对这些局部章节修订，其余已定共识保持不变）`
      : `- 受影响范围：全局方案复核`,
    `- 下游创作 Agent（Antigravity）具体卡点：${input.creatorNotes.trim()}`,
  ];

  if (input.draftExcerpt?.trim()) {
    promptLines.push('');
    promptLines.push('相关草稿摘录：');
    promptLines.push('```text');
    promptLines.push(input.draftExcerpt.trim().slice(0, 1500));
    promptLines.push('```');
  }

  promptLines.push('');
  promptLines.push(
    `请基于既有 v${pack.revision} 方案做定向增补/纠偏，明确更新变更点并产出 v${pack.revision + 1} 交付包。`,
  );

  const suggestedPrompt = promptLines.join('\n');

  // 持久化记录至 room_events 便于审计追踪（使用独立事件类型，不干扰现有 SSE 枚举）
  const db = getDb();
  const roomExists = db
    .prepare('SELECT id FROM rooms WHERE id = ?')
    .get(pack.roomId);
  if (roomExists) {
    db.prepare(
      `INSERT INTO room_events (room_id, run_id, event_type, payload_json, created_at)
       VALUES (?, ?, 'handoff.feedback_received', ?, ?)`,
    ).run(
      pack.roomId,
      pack.runId,
      JSON.stringify({
        feedbackId,
        packId: pack.id,
        parentRevision: pack.revision,
        feedbackType: input.feedbackType,
        affectedSectionIds: affectedIds,
        creatorNotes: input.creatorNotes,
        draftExcerpt: input.draftExcerpt?.slice(0, 1500),
        suggestedPrompt,
        createdAt: now,
      }),
      now,
    );
  }

  return {
    ok: true,
    feedbackId,
    packId: pack.id,
    roomId: pack.roomId,
    parentRevision: pack.revision,
    feedbackType: input.feedbackType,
    affectedSectionIds: affectedIds,
    message: `已记录创作反馈 (${feedbackId})，可直接将下方修订指令发回原讨论室发起 v${pack.revision + 1} 局部修订。`,
    suggestedPrompt,
    suggestedRevisionPrompt: suggestedPrompt,
    recommendedRoles: meta.recommendedRoles,
    createdAt: now,
  };
}
