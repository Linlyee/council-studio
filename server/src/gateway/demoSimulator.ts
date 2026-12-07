import { PRESET_META } from '../../../shared/types';
import type { PresetType } from '../../../shared/types';
import { sleepWithAbort } from './limiter';
import { estimateTokens } from './types';
import type { UnifiedStreamChunk, UnifiedTurnRequest } from './types';

function extractTopicHeadline(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/\s+/g, ' ')
    .replace(/^[「“"'【\[]+|[」”"'】\]]+$/g, '')
    .trim();
  if (!cleaned) return '多角色协同创意方案';
  return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
}

function getPresetLabel(preset?: string): string {
  if (preset && preset in PRESET_META) {
    return PRESET_META[preset as PresetType].label;
  }
  return PRESET_META.generic_brief.label;
}

function pickToneByPreset(preset?: string): string {
  switch (preset) {
    case 'short_video_script':
      return '口语干脆、前 3 秒直接抛画面反差，节奏紧凑，不说书面官话';
    case 'xiaohongshu_note':
      return '像一线过来人跟朋友真诚分享经验：短句有画面感、干货直接，拒绝营销号浮夸腔';
    case 'article_longform':
      return '克制锐利的专栏深度口吻：观点鲜明、层层递进、用真实反差细节立住说服力';
    case 'product_prd':
      return '务实清晰的工程产品语言：边界明确、取舍果断、每条都能直接验收';
    default:
      return '自然务实、先说重点、句句落到实处，绝不堆砌空洞形容词和 AI 官腔';
  }
}

/**
 * 为 Demo Simulator 构造贴合用户真实议题的流式思考与真人工作室口语对话。
 * 让零 API Key 的用户一开箱就能看到 4 位性格鲜明的伙伴自然接茬、互相拌嘴、一步步把方案磨亮。
 */
function buildDemoResponse(req: UnifiedTurnRequest): {
  reasoning: string;
  content: string;
} {
  const ctx = req.demoContext;
  const userPrompt =
    ctx?.userPrompt ||
    req.messages.filter((m) => m.role === 'user').at(-1)?.content ||
    '一起打磨一份既有新意又能落地的完整方案';
  const topic = extractTopicHeadline(userPrompt);
  const preset = (ctx?.outputPreset as PresetType | undefined) || 'generic_brief';
  const presetLabel = getPresetLabel(preset);
  const stage = ctx?.stage || 'EXECUTE';
  const roleType = ctx?.roleType || 'specialist';

  // -1. 董事长自定义专项任务定向执行（活人干完小活回到桌边自然同步）
  if (ctx?.isCustomTaskDispatch) {
    return buildDemoCustomTaskResponse(ctx, topic, presetLabel);
  }

  // 0. 顶尖合伙人圆桌办公室（Partner Roundtable）剧本：围桌提案 / 自然交锋 / 白板演进 v1->v2->v3
  if (
    stage === 'ROUNDTABLE_PITCH' ||
    stage === 'ROUNDTABLE_DEBATE' ||
    ctx?.isWhiteboardMerge
  ) {
    return buildDemoRoundtableResponse(req, topic, userPrompt, preset, presetLabel);
  }

  // 1. INTAKE 破题与扁平并行分工（严格输出 JSON，assigneeRoleId 100% 匹配真实参会角色）
  if (stage === 'INTAKE' || ctx?.expectsJson) {
    if (stage === 'SYNTHESIZE') {
      return buildDemoSynthesisJson(topic, userPrompt, preset, presetLabel, ctx?.blackboardSummary);
    }

    const participants = ctx?.participants ?? [];
    const nonSynth = participants.filter((p) => p.roleType !== 'synthesizer');
    const pool = nonSynth.length >= 2 ? nonSynth : participants;

    const taskTemplates: Array<{
      matchTypes: string[];
      title: string;
      description: string;
    }> = [
      {
        matchTypes: ['specialist'],
        title: `摸清受众痛点与核心切口：${topic.slice(0, 18)}`,
        description: `围绕「${topic}」挖出目标读者最真实的具体卡点与阅读场景，给 2~3 个有反差感的核心论据，推演内容标明待核实假设。`,
      },
      {
        matchTypes: ['moderator'],
        title: `理顺主线结构与篇幅节奏（${presetLabel}）`,
        description: `贴合「${presetLabel}」体裁，把「${topic}」排成 4 段好读又有推进感的骨架，说清开篇怎么抓人、结尾怎么自然带行动。`,
      },
      {
        matchTypes: ['critic'],
        title: `提前排雷与划出禁写红线`,
        description: `帮大家把「${topic}」最容易写俗、写虚的地方先揪出来，列出 3 条绝对不要踩的套话和风险点。`,
      },
      {
        matchTypes: ['synthesizer'],
        title: `对齐成稿口吻与验收标准`,
        description: `为「${topic}」定下最终方案文档和下游 AI 创作执行提示词的语气标准与自查清单。`,
      },
    ];

    const usedRoleIds = new Set<string>();
    const subtasks: Array<{
      title: string;
      description: string;
      assigneeRoleId: string;
    }> = [];

    for (const tpl of taskTemplates) {
      if (subtasks.length >= Math.min(pool.length, 4)) break;
      const candidate =
        pool.find((p) => tpl.matchTypes.includes(p.roleType) && !usedRoleIds.has(p.roleId)) ||
        pool.find((p) => !usedRoleIds.has(p.roleId));
      if (candidate) {
        usedRoleIds.add(candidate.roleId);
        subtasks.push({
          title: tpl.title,
          description: tpl.description,
          assigneeRoleId: candidate.roleId,
        });
      }
    }

    for (const p of pool) {
      if (subtasks.length >= 5) break;
      if (!usedRoleIds.has(p.roleId)) {
        usedRoleIds.add(p.roleId);
        subtasks.push({
          title: `${p.roleName}专项视角补充`,
          description: `从「${p.roleName}」的角度围绕「${topic}」给出独立、直白、可落地的核心建议。`,
          assigneeRoleId: p.roleId,
        });
      }
    }

    const planObj = {
      problemBrief: `围绕「${topic}」，按「${presetLabel}」的方向分成受众洞察、主线节奏和避坑排雷 ${subtasks.length} 条线各自独立想透，碰完刺之后汇总成可直接用于任意 AI 工具或创作 Agent 的最终方案文档。`,
      goals: [
        `帮「${topic}」锁定一个够锐利、不落俗套的核心主论点`,
        `排出一套贴合「${presetLabel}」体裁、好读又好落地的结构骨架`,
        `提前划清禁止写入的套话边界，避免后续写稿跑偏`,
      ],
      constraints: [
        '不编造没有来源的数字或机构引用，经验推演必须显性标注待核实',
        '先各自独立想透再碰观点，拒绝顺着别人说客套话',
        '最终产物清晰通用，可直接作为最终方案文档或交给任意 AI 创作工具执行',
      ],
      subtasks,
    };

    return {
      reasoning:
        `把「${topic}」和「${presetLabel}」的要求过了一遍，屋里现在有 ${participants.length} 位伙伴。` +
        `拆成 ${subtasks.length} 条互不撞车的方向各自独立构思，避免大家一开始就互相影响。`,
      content: JSON.stringify(planObj, null, 2),
    };
  }

  // 2. EXECUTE 盲发执行阶段（自然人话短段落）
  if (stage === 'EXECUTE') {
    if (roleType === 'critic') {
      return {
        reasoning:
          `先不看其他人的初稿，单独给「${topic}」做一轮排雷：最怕写着写着滑回宏大背景铺垫、贩卖空焦虑和瞎编数据。`,
        content: `先说句大实话，围绕「${topic}」最容易翻车的不是料不够，而是写得太像四平八稳的教科书——字字正确，但没人想往下看。

我建议从一开始就先把下面三个坑焊死：
- **砍掉“时代大背景”开篇**：前 100 字只要出现宏大趋势铺垫，读者 5 秒就划走了，直接甩一个真实尴尬现场比啥都管用。
- **别硬塞没出处的百分比**：凡是背景资料里没给的数字，要么标明 \`[待核实假设]\`，要么老老实实讲因果道理，千万别瞎编“效率提升 300%”。
- **主动交代“不适合谁”**：敢把失效条件和适用边界摊开讲，专业信任感反而立刻拉满。`,
      };
    }

    if (roleType === 'moderator') {
      return {
        reasoning:
          `顺着「${presetLabel}」的节奏帮「${topic}」搭个轻快好读的四段架子，重点把前 15% 的钩子和收尾的小行动定扎实。`,
        content: `按「${presetLabel}」的阅读习惯，我觉得「${topic}」不用铺大摊子，四段推下来最顺手：

- **开篇抓现场（约 15%）**：直接扔一个受众昨天刚踩过的具体坑，别寒暄，三句话亮出反常识主观点。
- **拆透卡在哪（约 25%）**：拿同一个场景把常规做法为什么老返工讲明白，读者才会真的点头。
- **给能照抄的步骤（约 40%）**：浓缩成 3 个明确动作，每一步说清“先做什么、做到什么算合格”。
- **划边界加轻行动（约 20%）**：补两个常见误区，最后留一个 5 分钟就能试的小核对清单，顺理成章促成收藏互动。`,
      };
    }

    return {
      reasoning:
        `站在真实受众角度琢磨「${topic}」：大家并不缺抽象概念，缺的是能把模糊念头变清晰、直接拿来照做的具体参考。`,
      content: `我觉得围绕「${topic}」，最打动读者的不是列一份面面俱到的大清单，而是戳中那个“想法挺多、真动笔又一团乱”的真实瞬间。

我想重点把三件事讲透：
- **瞄准一线实干人群**：他们看过太多空泛攻略，只要前两段够真实、够贴近日常工作流，就会一直读下去。
- **立住两条实在观点**：先独立想透再碰想法，比一上来和稀泥质量高得多；同时把“决定不写什么”写明白，成稿立马清爽一半。
- **留一个贯通对照案例 \`[待核实假设]\`**：用同一个真实选题对比“单次直出”和“先碰撞再收敛”的成品差距，后续建议创作者换成自己亲历的例子，说服力会翻倍。`,
    };
  }

  // 3. CROSS_REVIEW 红队挑刺阶段（保留小节标题兼容 extractCritiquesFromText，口吻自然犀利）
  if (stage === 'CROSS_REVIEW') {
    return {
      reasoning:
        `过了一遍大家的初稿，方向是对的，但有两个明显软肋：案例还浮在半空不够具体，禁用口吻也太笼统，得直接挑出来改。`,
      content: `大方向没跑偏，但拿出去真打还差两把火——现在的稿子案例偏虚，语气边界也没锁死，下面直接挑干货说。

### 硬伤质疑 (Blocker / Major)
- **[Major · 案例太散太虚]**：现在讲道理偏多，缺少一个从头用到尾的具体场景样本。替代建议：让开头痛点和中间实操共用同一个真实工作流案例，别每段换一个新例子把读者绕晕。
- **[Major · 禁用口吻太笼统]**：光写“不要 AI 味”根本拦不住写稿惯性。替代建议：直接在负面风格清单里把“总而言之、值得注意的是、不妨、一方面另一方面”这类词点名禁掉。

### 遗漏盲区 (Missing)
- 结尾还差一个**“5 分钟就能照着做”的极简上手动作**，得给读者 3 条一眼就能勾的自查项，才容易引发收藏。

### 明确否决项 (Reject & Ban)
- **否决「行业趋势大背景铺垫开篇」**：太浪费首屏注意力，彻底禁写。
- **否决「未经核实的百分比效果承诺」**：没有原始出处的数字一概不准硬编，改成逻辑拆解或标出真实案例占位槽。`,
    };
  }

  // 4. SYNTHESIZE 终审收敛阶段
  return buildDemoSynthesisJson(topic, userPrompt, preset, presetLabel, ctx?.blackboardSummary);
}

function buildDemoSynthesisJson(
  topic: string,
  userPrompt: string,
  preset: PresetType,
  presetLabel: string,
  _blackboardSummary?: string,
): { reasoning: string; content: string } {
  const tone = pickToneByPreset(preset);
  const shortTitle = topic.length > 28 ? topic.slice(0, 28) : topic;

  const synthesisDraft = {
    meta: {
      title: `${shortTitle} · 最终方案文档`,
      one_line_pitch: `围绕「${topic}」经多轮团队碰撞定型的「${presetLabel}」方案，观点锋利、结构清爽，可直接用于任意 AI 工具或创作者执笔。`,
    },
    intent: {
      objective: `围绕用户需求「${userPrompt.slice(0, 120)}」，输出一份观点鲜明、节奏紧凑、说人话且可立即落地执行的「${presetLabel}」成品。`,
      cta: '文末给出 3 条 5 分钟内可对照勾选的自检清单，引导读者先挑一步试起来并欢迎留言交流真实卡点。',
      success_metrics: [
        '前 15% 直接切入具体真实场景痛点，零宏大趋势铺垫',
        '全篇围绕单一主论点推进，开篇与实战共用同一个真实场景做前后对照',
        '100% 遵守负面禁写边界，不出现未经证实的虚构数据与 AI 官腔',
      ],
      target_audience: {
        persona: '讲究实效的一线创作者、独立产品/策略负责人与小型创意团队',
        pain_points: [
          '一个人闷头想容易钻牛角尖，方案缺少锋利切口和反例校验',
          '想法零散不好收敛，真动笔时结构容易散架',
          '直接丢给 AI 写稿经常满篇官话套话，还漏掉关键限制条件',
        ],
        sophistication_level: 'practitioner',
        consumption_context: '高频实操参考与碎片化精读并存，需要重点直观、案例有画面感',
      },
    },
    core_strategy: {
      thesis: `做好「${shortTitle}」靠的不是把信息堆满，而是先用不同视角的直面碰撞锁死唯一切口，再用“单一真实场景前后对照 + 明确不写什么”稳住高水准输出。`,
      differentiation:
        '彻底绕开宏大科普和营销口号，用真实翻车现场的前后对比，配合坦诚的适用边界，迅速立住专业信任感。',
      key_messages: [
        {
          id: 'km_1',
          claim: '切口够锋利胜过面面俱到：死磕一个高频真实场景把因果讲透',
          supporting_angle: '以大家刚经历过的翻车瞬间破冰，零门槛拉起共鸣',
          priority: 'must_have',
        },
        {
          id: 'km_2',
          claim: '三步可照抄的执行路径：每步交代清前提、动作与验收感',
          supporting_angle: '消除“道理都懂但第一步不知道干啥”的落差',
          priority: 'must_have',
        },
        {
          id: 'km_3',
          claim: '把“不写什么”和失效边界摆在明面上',
          supporting_angle: '主动划清边界，比盲目吹效果更让懂行的人买账',
          priority: 'should_have',
        },
      ],
    },
    structure: {
      sections: [
        {
          section_id: 'sec_01',
          title: '破局开篇：直接切进真实翻车现场',
          goal: '在前 15% 篇幅内用具体生活/工作画面留住读者，干脆亮出唯一主论点',
          key_points: [
            '禁止“随着时代发展”式寒暄，三句话还原受众最熟悉的一次返工卡壳瞬间',
            '一针见血点出常规套路为什么越改越平庸',
            '亮出全文唯一主论点，建立清晰阅读预期',
          ],
          target_length: preset === 'short_video_script' ? '0-10秒' : '250-350字',
          transition_hint: '从表面尴尬切到背后真正卡住的根因',
        },
        {
          section_id: 'sec_02',
          title: '拆透根因：为什么常规做法老在原地打转',
          goal: '用同一场景把核心症结讲透，并坦诚交代这套打法的适用边界',
          key_points: [
            '拆清两大隐形病灶：单一视角盲从，以及事前没立好“不写什么”的禁区',
            '沿用第 1 节的场景展示旧办法具体卡在哪一步',
            '主动说明轻任务或纯灵感记录不必过度折腾，增强客观可信度',
          ],
          target_length: preset === 'short_video_script' ? '10-25秒' : '450-600字',
          transition_hint: '自然引出换一种做法后的三步改造对照',
        },
        {
          section_id: 'sec_03',
          title: '实战对照：三步把模糊念头磨成好作品',
          goal: '给出高密度、步骤清晰、同一场景前后对照的核心实操方法',
          key_points: [
            'Step 1 先划禁区：开工前写清 3 条绝不触碰的平庸写法',
            'Step 2 多视角碰刺：先独立想透再直面挑错，把好点子叠在一起',
            'Step 3 固化执行蓝图：用同一场景对比改前与改后的肉眼差距，交代每步验收点',
          ],
          target_length: preset === 'short_video_script' ? '25-50秒' : '800-1100字',
          transition_hint: '从实操对照收束到避坑提醒与极简第一步行动',
        },
        {
          section_id: 'sec_04',
          title: '避坑提醒与 5 分钟上手清单',
          goal: '沉淀可收藏的 3 条快检动作，促成低阻力尝试与自然互动',
          key_points: [
            '挑出 2 个新手最容易走偏的误区和绕开办法',
            '给出 3 项 5 分钟内能逐条勾选的自检清单',
            '用一句克制有劲的话收尾，引导读者留言交流自己的真实卡点',
          ],
          target_length: preset === 'short_video_script' ? '50-60秒' : '250-350字',
          transition_hint: '利落收尾，不煽情不喊口号',
        },
      ],
    },
    style_and_guardrails: {
      tone_voice: tone,
      style_do: [
        '像资深同行面对面聊天一样先讲重点，多用短句和有画面感的动词',
        '全篇死磕同一个真实场景做前后对照，让读者读起来顺畅不跳戏',
        '坦诚交代经验推演的假设前提，不故作高深',
      ],
      style_dont: [
        '严禁使用“总而言之、综上所述、值得注意的是、不容忽视、换言之”等高频 AI 腔套话',
        '严禁写成一二三公文汇报体，拒绝空泛排比鸡汤',
      ],
      hard_constraints: [
        `贴合「${presetLabel}」体裁节奏与篇幅配比`,
        '严禁编造未经证实的统计百分比、调研报告或虚假名人名言',
        '示例场景须标注为示意样本，方便创作者替换为自身亲历案例',
      ],
      negative_constraints: [
        '禁止使用“在当今行业高速发展的时代”式宏大趋势铺垫开篇',
        '禁止贩卖空泛焦虑或做夸大其词的效果承诺',
        '禁止既想科普零基础又想深聊专家细节导致受众定位撕裂',
      ],
    },
    adopted: [
      {
        topic: '开篇与场景连贯性',
        decision: '砍掉抽象定位口号，改用单一高频真实场景从开篇一路贯通到三步实战对照',
        proposed_by: '陆鸣 & 苏禾 & 陈澈',
        rationale: '极大降低读者切换理解成本，开篇更有代入感、实操部分更有说服力',
        decided_by: 'consensus',
      },
      {
        topic: '去 AI 官腔与收尾行动',
        decision: '将禁用词汇显性列成清单，并把收尾改成 5 分钟就能对着勾的 3 项小自检',
        proposed_by: '陆鸣 & 林深',
        rationale: '下游任意 AI 工具或创作者拿到后都能一眼看懂边界，读者也更容易照着试',
        decided_by: 'moderator',
      },
    ],
    rejected: [
      {
        topic: '开篇切入方式',
        rejected_option: '宏大行业趋势与大背景铺垫开篇',
        proposed_by: '常规默认套路',
        rejection_reason: '前 15% 信息密度太低，读者 5 秒就划走且 AI 味重',
        promote_to_negative_constraint: true,
      },
      {
        topic: '数据支撑策略',
        rejected_option: '凭感觉硬写具体百分比提升承诺',
        proposed_by: '初稿假设',
        rejection_reason: '无来源数字极易穿帮伤信任，改用因果拆解并预留真实案例槽位',
        promote_to_negative_constraint: true,
      },
    ],
    open_questions: [
      {
        question: '是否需要把示意场景替换成你自己的一个亲历案例，让开篇和实战更有个人质感？',
        handling_mode: 'ask_human_first',
        suggested_default: '如暂不提供，先用清晰标注的典型工作流场景成稿，并在文末提示可替换位置。',
      },
    ],
  };

  return {
    reasoning:
      `把团队白板终稿、几轮挑刺修正和明确淘汰的旧思路全理顺了，整理成结构清晰、通用的最终方案文档与创作执行提示词，拿到任何 AI 工具或自己动笔都能直接开工。`,
    content: JSON.stringify(synthesisDraft, null, 2),
  };
}

// ==================== 8 维独立人格路由与自定义角色防复读变体 ====================

type PartnerPersona =
  | 'growth'
  | 'insight'
  | 'logic'
  | 'challenger'
  | 'producer'
  | 'researcher'
  | 'auditor'
  | 'editor';

const PERSONA_CYCLE: readonly PartnerPersona[] = [
  'growth',
  'insight',
  'logic',
  'challenger',
  'producer',
  'researcher',
  'auditor',
  'editor',
];

const CUSTOM_ANGLE_PROFILES = [
  {
    angle: '实操成本与上手门槛',
    pitchHook: '别只看效果漂亮，咱们得先算清普通人照着做要花多少时间成本！',
    pitchLead: '把执行门槛压低到一个人半小时就能跑通，这方案才算真能落地',
    debateHook: '落地耗时和精力成本得卡死，太重的话大家收藏完也懒得动手！',
    debateAction: '把每个关键动作标出“省力替代版”，让人零压力迈出第一步',
    closeHook: '执行成本和省力路径都理顺了，普通团队照着跑完全没负担！',
  },
  {
    angle: '跨界案例与类比表达',
    pitchHook: '顺着本行讲容易审美疲劳，借个跨行业生活类比一下就讲透了！',
    pitchLead: '用一个外行听一遍就懂的生活类比，比十句专业解释都管用',
    debateHook: '中间那段概念偏干，加个反差感强的生活类比读者立马秒懂！',
    debateAction: '在第 2 节塞进一个大家日常都遇过的类比画面，把抽象因果变具象',
    closeHook: '类比画面自然不生硬，读起来既轻巧又有记忆点，我这边过关！',
  },
  {
    angle: '二次传播与可复用模板',
    pitchHook: '给读者留一张能直接抄去改的填空卡片，转发和收藏会翻一倍！',
    pitchLead: '好内容不仅要好读，还得带走一张拿来就能填空的实操模板',
    debateHook: '干货讲透了，再多送一张一页纸速查卡，读者铁定愿意转发给同事！',
    debateAction: '把核心步骤压成 4 行可复制的对照清单，贴在文末方便直接抄作业',
    closeHook: '带走模板已经够清爽好抄了，完全达到直接发布的标准！',
  },
  {
    angle: '长期复利与迭代演进',
    pitchHook: '别只管这一次爆不爆，顺手把后续能持续复用的方法沉淀下来！',
    pitchLead: '把单次解法抽成下次还能照用的轻规律，整篇的含金量会高一截',
    debateHook: '把短期见效和长期沉淀分开交代，懂行的读者一眼就看得出深度！',
    debateAction: '在收尾补一句“跑完第一遍后下一周怎么复盘升级”，给足后续想象空间',
    closeHook: '短期上手和长期复盘兼顾得很稳，没有短视感，赞成定稿！',
  },
  {
    angle: '视觉排版与扫读节奏',
    pitchHook: '现在大家都是滑屏扫读，每一屏必须留一个一眼能停住的视觉锚点！',
    pitchLead: '把密密麻麻的文字块拆成“短句结论 + 直观对比”，扫读体验立马上台阶',
    debateHook: '第 3 节信息密度有点高，拆成小标题加粗重点，手机上看才不累眼！',
    debateAction: '控制每段不超过 3 行，给每步配一个 6 字以内的动作短标签',
    closeHook: '排版呼吸感和扫读重点都很舒服，一眼就能抓到精华，没意见！',
  },
  {
    angle: '新手第一眼理解测试',
    pitchHook: '假设读者完全没背景知识，前两段千万别蹦出让人发懵的行话！',
    pitchLead: '站在第一次接触这事的新人视角，把最容易误解的前提先一句点破',
    debateHook: '刚顺着新手视角扫了一遍，有一两处术语可以换成更直白的日常词！',
    debateAction: '把晦涩缩写换成人话解释，让第一次看的人也能顺畅跟上整套思路',
    closeHook: '零背景新人顺着读也完全不卡壳，亲和力和专业度平衡得很好！',
  },
  {
    angle: '竞品错位与差异打法',
    pitchHook: '别跟满大街的热门写法硬碰硬，挑一个别人没讲透的细分切角打错位！',
    pitchLead: '避开大家都挤破头的泛泛科普，死磕对手懒得写细的那个真实死角',
    debateHook: '这块的错位优势还能再往前顶半步，把“为什么别人做不到”点明白！',
    debateAction: '补充一条针对常见竞品方案软肋的对比点评，让差异化一眼立住',
    closeHook: '错位切口够犀利又不踩拉踩雷区，辨识度很足，同意收口！',
  },
  {
    angle: '现场防呆与容错兜底',
    pitchHook: '真干活时总有突发意外，提前写清“跑偏了怎么 2 分钟救回来”最实用！',
    pitchLead: '好方案不光讲顺风怎么赢，更要写明卡壳半路时怎么快速兜底',
    debateHook: '顺风路径很顺了，顺手补一条“做到一半发现不对劲怎么止损”更踏实！',
    debateAction: '在避坑段加上一个极简回退检查点，防止读者一遇到小卡点就放弃',
    closeHook: '防呆检查和止损兜底都交代明白了，实操安全感拉满，可以定稿！',
  },
] as const;

function shortPartnerName(fullName: string): string {
  return fullName.split(/[·\s（(]/)[0]?.trim() || fullName;
}

function detectPartnerPersona(
  roleId: string,
  roleName: string,
  speakerIndex: number,
): PartnerPersona {
  const idLower = (roleId || '').toLowerCase();
  const nameLower = (roleName || '').toLowerCase();

  // 1. 优先精确匹配 8 个内置出厂角色 ID，确保 1~8 号绝对零撞桶
  if (idLower === 'role_partner_growth') return 'growth';
  if (idLower === 'role_partner_insight') return 'insight';
  if (idLower === 'role_partner_logic') return 'logic';
  if (idLower === 'role_partner_challenger') return 'challenger';
  if (idLower === 'role_preset_moderator') return 'producer';
  if (idLower === 'role_preset_specialist') return 'researcher';
  if (idLower === 'role_preset_critic') return 'auditor';
  if (idLower === 'role_preset_synthesizer') return 'editor';

  // 2. 其次按角色名称特征精准落桶（扩展 4 角色优先于泛关键词）
  if (nameLower.includes('总策划') || nameLower.includes('主持') || nameLower.includes('moderator') || nameLower.includes('制片')) {
    return 'producer';
  }
  if (nameLower.includes('调研') || nameLower.includes('研究') || nameLower.includes('specialist') || nameLower.includes('情报')) {
    return 'researcher';
  }
  if (nameLower.includes('红队') || nameLower.includes('批判') || nameLower.includes('critic') || nameLower.includes('审计') || nameLower.includes('风控')) {
    return 'auditor';
  }
  if (nameLower.includes('终审') || nameLower.includes('主编') || nameLower.includes('synthesizer') || nameLower.includes('文字把关')) {
    return 'editor';
  }
  if (nameLower.includes('林深') || nameLower.includes('增长') || nameLower.includes('战略')) {
    return 'growth';
  }
  if (nameLower.includes('苏禾') || nameLower.includes('洞察') || nameLower.includes('产品')) {
    return 'insight';
  }
  if (nameLower.includes('陈澈') || nameLower.includes('架构') || nameLower.includes('逻辑')) {
    return 'logic';
  }
  if (nameLower.includes('陆鸣') || nameLower.includes('锋芒') || nameLower.includes('挑战')) {
    return 'challenger';
  }

  return PERSONA_CYCLE[Math.abs(speakerIndex) % PERSONA_CYCLE.length];
}

/**
 * 计算同一房间内当前角色是否与前面的伙伴落入同一人格桶（用于第 9~16 号自定义角色自动切换专属变体，杜绝复读）。
 */
function resolveCustomCollisionInfo(
  ctx: NonNullable<UnifiedTurnRequest['demoContext']>,
  persona: PartnerPersona,
  speakerIndex: number,
): { collisionRank: number; tagline: string; angleIndex: number } {
  const participants = ctx.participants ?? [];
  const selfIdx = participants.findIndex((p) => p.roleId === ctx.roleId);
  const selfMeta = selfIdx >= 0 ? participants[selfIdx] : undefined;
  let collisionRank = 0;
  let globalCollisionOrdinal = 0;

  // 逐位统计前序参与者，保证 8 主视角 + 最多 8 自定义切角在 1~16 人房间内 100% 互斥
  const seenPersonas = new Set<PartnerPersona>();
  const limit = selfIdx >= 0 ? selfIdx : 0;
  for (let i = 0; i < limit; i += 1) {
    const p = participants[i];
    const pPersona = detectPartnerPersona(p.roleId, p.roleName, i);
    if (seenPersonas.has(pPersona)) {
      globalCollisionOrdinal += 1;
    } else {
      seenPersonas.add(pPersona);
    }
    if (pPersona === persona) {
      collisionRank += 1;
    }
  }

  const angleIndex =
    (collisionRank > 0 ? globalCollisionOrdinal : Math.max(0, speakerIndex)) %
    CUSTOM_ANGLE_PROFILES.length;

  return {
    collisionRank,
    tagline: (selfMeta?.tagline || '').trim(),
    angleIndex,
  };
}

// ==================== 董事长自定义专项任务（活人干完小活回到桌边自然汇报） ====================

function buildDemoCustomTaskResponse(
  ctx: NonNullable<UnifiedTurnRequest['demoContext']>,
  topic: string,
  presetLabel: string,
): { reasoning: string; content: string } {
  const taskTitle = (ctx.customTaskTitle || topic).trim();
  const taskDesc = (ctx.customTaskDescription || '').trim();
  const speakerIndex = ctx.speakerIndex ?? 0;
  const persona = detectPartnerPersona(ctx.roleId, ctx.roleName, speakerIndex);
  const { collisionRank, tagline, angleIndex } = resolveCustomCollisionInfo(
    ctx,
    persona,
    speakerIndex,
  );
  const selfShort = shortPartnerName(ctx.roleName);
  const peerHint = ctx.recentPeerUtterances?.at(-1);
  const peerShort = peerHint ? shortPartnerName(peerHint.roleName) : '';
  const descHint = taskDesc ? `（已对照“${taskDesc.slice(0, 44)}”校准）` : '';

  // 第 9~16 号或同桶自定义角色：结合角色名、专长与独立切角输出专属汇报
  if (collisionRank > 0) {
    const profile = CUSTOM_ANGLE_PROFILES[angleIndex];
    const focusLabel = tagline || profile.angle;
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `刚听完${peerShort}的拆解，我站在「${selfShort} · ${focusLabel}」的角度帮大家补一块关键拼图——「${taskTitle}」只要把${profile.angle}抓准，整份方案立马更耐看。`
        : `刚按「${selfShort}」这边最擅长的「${focusLabel}」把「${taskTitle}」跑了一遍，结论很直白：${profile.pitchLead}。`;

    return {
      reasoning: `从「${selfShort}」专注的「${focusLabel}」出发过了一遍「${taskTitle}」，避免和前几位伙伴重复观点，专门把${profile.angle}这块补齐。`,
      content: `${lead}

直接并进当前「${presetLabel}」白板的话，我建议落这三处：
- **先扣住「${profile.angle}」**：${profile.debateAction}${descHint}。
- **给一条专属自检问题**：动笔前拿「${selfShort}」的视角反问一句“这里有没有让目标读者多绕半步弯”，有就当场删改。
- **保留事实与经验的界线**：推演部分统一标明 \`[待核实假设]\`，确保和主方案的调性严丝合缝。`,
    };
  }

  if (persona === 'growth') {
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `听完${peerShort}的思路，我从传播切口和抓人钩子的角度把「${taskTitle}」再往前推一把：别铺背景，直接把“和常规做法一眼能看出的反差”甩到最前面。`
        : `刚帮大家把「${taskTitle}」扒了一遍，我的判断很直接：别在这块铺太多背景，直接把“和常规做法一眼能看出的区别”拍在前面，传播力立马出来。`;

    return {
      reasoning: `刚去工位把「${taskTitle}」琢磨了一遍，核心得帮大伙把差异化记忆点和传播钩子拎出来，别写得平平无奇。`,
      content: `${lead}

具体塞进主方案的话，我建议动这三处：
- **先立一句好转述的核心主张**：把「${taskTitle}」最值钱的亮点压进 15 个字以内，让读者看完顺口就能复述给同事。
- **补一张直白对比卡**：把大家现在常踩的旧方式和新方案并排放，比干讲道理好懂十倍${descHint}。
- **顺手挂个低门槛小动作**：收尾别只喊口号，留一个 3 分钟就能试的小步骤，收藏和转化率会稳很多 \`[待核实假设]\`。`,
    };
  }

  if (persona === 'insight') {
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `顺着${peerShort}刚才聊的，我替真实读者先代入走了一遍「${taskTitle}」，发现有两处体感特别容易让人划走——大家不怕方案短，怕的是读完觉得“跟我眼下的麻烦没关系”。`
        : `刚顺着「${taskTitle}」琢磨了一圈用户体感，发现有两个特别容易被忽略的细节——读者其实不怕方案短，怕的是读完觉得“跟我眼下的麻烦没关系”。`;

    return {
      reasoning: `站在真实读者的视角把「${taskTitle}」过了一遍，大家常犯的毛病是自说自话，得把读者真实卡壳的画面补进方案里。`,
      content: `${lead}

我觉得可以马上往白板里补这三条：
- **把抽象受众换成具体画面**：别泛泛写“目标人群”，直接写出他在什么时间、遇到什么卡点时最需要「${taskTitle}」。
- **照顾一下阅读情绪转折**：先接住他的烦躁点，再顺手给个“原来换个思路这么省事”的松弛感，比硬灌干货舒服得多。
- **留一个亲历案例替换位 \`[待核实假设]\`**：目前先放一个贴近一线工作的示意场景${descHint}，定稿前如果能换成真实经历，感染力直接拉满。`,
    };
  }

  if (persona === 'logic') {
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `前面${peerShort}把方向点得很清楚了，我来帮大家把「${taskTitle}」按回地面，理成一套跟当前「${presetLabel}」主线严丝合缝的落地方案。`
        : `「${taskTitle}」我理出了一套拿来就能并进主方案的落地做法，不用绕弯子，重点是让前因后果和当前「${presetLabel}」的主线严丝合缝。`;

    return {
      reasoning: `把「${taskTitle}」和当前「${presetLabel}」白板主线对了一下账，重点是帮大家拆成清楚可落地的步骤，别跟前面的观点打架。`,
      content: `${lead}

建议直接按这三步收进白板：
- **先对齐前提再给动作**：把「${taskTitle}」拆成“输入条件 → 具体做法 → 怎么算合格”三小块，谁拿去执行都不会理解跑偏。
- **补上两个防卡壳预案**：提前写明最容易拖慢进度的环节怎么降级处理，省得真干活时返工${descHint}。
- **把经验估算和既定事实分开写**：凡是没有原始出处的量化参考一律标注 \`[待核实假设]\`，整份方案经得起挑剔的同行细看。`,
    };
  }

  if (persona === 'producer') {
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `接着${peerShort}的话茬，我按总策划的节奏表把「${taskTitle}」放进整套「${presetLabel}」里排了一下档期，最关键的是别让这块喧宾夺主或把节奏拖慢。`
        : `刚从整盘节奏和叙事推进的角度把「${taskTitle}」排了一遍：好点子放错位置就会变累赘，得把它卡在读者最想看答案的那个呼吸点上。`;

    return {
      reasoning: `从总策划的全局编排视角看「${taskTitle}」，核心是管住首屏钩子、中段悬念推进和各环节篇幅配比，避免虎头蛇尾。`,
      content: `${lead}

往主白板里编排时，我建议这么卡节奏：
- **定死它出现的最佳节拍**：把「${taskTitle}」切成“3 秒抛钩子 → 30% 篇幅讲反差 → 一句过渡句引出实操”，绝不拖泥带水${descHint}。
- **明确谁唱主角、谁打辅助**：这块只负责推高一个情绪或认知峰点，别把所有支线观点全塞进来互相抢戏。
- **预埋前后呼应的回收句**：前头抛出的问题在结尾顺手收回来，整份方案读完会特别完整利落。`,
    };
  }

  if (persona === 'researcher') {
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `顺着${peerShort}刚才指的方向，我专门把「${taskTitle}」里的证据和样本缺口摸了一遍——观点够锐利了，但想让懂行的人彻底服气，还得补上硬核对照材料。`
        : `刚顺着「${taskTitle}」做了一轮资料与竞品对照盘点，最核心的发现是：市面上多数说法都停在口号层，谁先拿出可核验的对比样本谁就赢了。`;

    return {
      reasoning: `用深度调研视角给「${taskTitle}」补证据底座：把“凭感觉说好”升级成“拿一手样本与横向对照说话”，同时严格隔离待核实推演。`,
      content: `${lead}

建议给白板补足下面三块干货弹药：
- **加一组横向对照样本 \`[待核实假设]\`**：把 2~3 种常见主流做法按成本、耗时和失误率拉在同一张表里对比，高下立判${descHint}。
- **把论点全挂上出处标签**：背景附件里已证实的事实直接高亮引用，团队推演的估算统一打上 \`[待核实假设]\` 方便后续替换实测数据。
- **挑一个最容易被质疑的数据点提前备答**：给出清晰推导口径，别让外行觉得玄、内行觉得虚。`,
    };
  }

  if (persona === 'auditor') {
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `刚听完${peerShort}的方案，我专门用红队反例压测把「${taskTitle}」往最糟的情况推了一遍——顺风局写得很漂亮，但有两个极端翻车场景必须先打补丁。`
        : `刚给「${taskTitle}」做了轮极端边界与反例压测：咱们别只算顺风局，一旦遇到预算紧、时间赶或读者挑刺，下面两处最容易当场穿帮。`;

    return {
      reasoning: `从红队极端边界与反例压测角度审视「${taskTitle}」，专门找逻辑漏洞、执行失败诱因和止损底线。`,
      content: `${lead}

并入主方案前，建议先加上这三道安全阀：
- **给出反例失效条件**：明确写清哪类团队、哪种前置条件不具备时千万别照搬「${taskTitle}」，堵死“用了不管用”的口碑反噬${descHint}。
- **压力测试最脆弱的一环**：假设中间某步没人配合或数据拿不到，提前附一个最小可用降级方案。
- **列 2 条硬性止损红线**：一旦成稿滑向夸大承诺或空洞口号，立刻回退重写，绝不凑合带病上线。`,
    };
  }

  if (persona === 'editor') {
    const lead =
      ctx.isGroupConsensusTask && peerShort
        ? `前面${peerShort}把料都攒齐了，我从终审主编的角度帮「${taskTitle}」过了一遍文字锐度和阅读爽感——料够硬，但精简掉 25% 的铺垫字数会更有杀伤力。`
        : `站在终审主编的成稿标准看「${taskTitle}」，现在最缺的不是再往里塞观点，而是把好观点磨得足够锋利、读起来一口气不停顿。`;

    return {
      reasoning: `按终审主编的阅读体验与成稿锐度审视「${taskTitle}」，重点抓删废话、提炼小标题钩子与段间自然衔接。`,
      content: `${lead}

我建议并进白板时直接按这三条精修：
- **先砍 20% 废话和重复铺垫**：每段只留一个最带劲的动词判断，删掉所有温吞水过渡词${descHint}。
- **把小标题改成“结论句”**：别写干巴巴的名词短语，让读者光扫小标题就能抓到 80% 的精华。
- **打磨首尾两句的留白感**：第一句利落入戏，最后一句克制有力，整段嵌进「${presetLabel}」里马上像专栏级成品。`,
    };
  }

  // challenger
  const lead =
    ctx.isGroupConsensusTask && peerShort
      ? `听完${peerShort}的拆解，我最后给「${taskTitle}」做一轮挑刺压测：思路没毛病，但真往里写时有两个暗坑必须提前绕开。`
      : `刚给「${taskTitle}」做了轮反套路检视，先说大实话：如果顺着常规套路写，大概率会滑成一份谁都挑不出毛病、但谁也不会记住的平庸段落。`;

  return {
    reasoning: `给「${taskTitle}」做了一轮反平庸挑刺，先揪出最容易踩空的乐观假设，再给更狠的替代招。`,
    content: `${lead}

我建议马上砍虚留实，重点改这三点：
- **挑破一个藏在暗处的乐观假设**：别默认读者天生有耐心看完铺垫，把「${taskTitle}」最反常识的判断直接提炼到第一句。
- **把“绝不写什么”写死**：明确禁止空泛形容词、夸大效果承诺和重复车轱辘话${descHint}。
- **坦诚交代不适用边界**：补一句什么情况下不需要这么折腾，读者反而会觉得咱们团队真懂行、没在忽悠人。`,
  };
}

// ==================== 顶尖合伙人圆桌办公室真人剧本 ====================

function buildDemoRoundtableResponse(
  req: UnifiedTurnRequest,
  topic: string,
  userPrompt: string,
  preset: PresetType,
  presetLabel: string,
): { reasoning: string; content: string } {
  const ctx = req.demoContext!;
  const stage = ctx.stage;
  const round = ctx.round ?? 1;
  const speakerIndex = ctx.speakerIndex ?? 0;
  const participants = ctx.participants ?? [];
  const peers = participants.filter((p) => p.roleId !== ctx.roleId);
  const shortTitle = topic.length > 26 ? topic.slice(0, 26) : topic;

  // A. 中央白板融合演进（v1 / v2 / v3）
  if (ctx.isWhiteboardMerge) {
    const nextVersion = (ctx.currentProposalVersion ?? 0) + 1;
    const contributors = participants.map((p) => shortPartnerName(p.roleName));
    const pGrowth = shortPartnerName(
      participants.find((p) => detectPartnerPersona(p.roleId, p.roleName, 0) === 'growth')?.roleName ||
        participants[0]?.roleName ||
        '林深',
    );
    const pInsight = shortPartnerName(
      participants.find((p) => detectPartnerPersona(p.roleId, p.roleName, 1) === 'insight')?.roleName ||
        participants[1]?.roleName ||
        '苏禾',
    );
    const pLogic = shortPartnerName(
      participants.find((p) => detectPartnerPersona(p.roleId, p.roleName, 2) === 'logic')?.roleName ||
        participants[2]?.roleName ||
        '陈澈',
    );
    const pChallenger = shortPartnerName(
      participants.find((p) => detectPartnerPersona(p.roleId, p.roleName, 3) === 'challenger')?.roleName ||
        participants[3]?.roleName ||
        '陆鸣',
    );

    if (nextVersion === 1) {
      const v1 = {
        title: `${shortTitle} · 方案白板 v1`,
        summary: `把 ${contributors.join('、')} 第一轮各自的想法摊上白板理出了初版主线：核心切口和四段结构有了雏形，下一轮重点把开篇锐度和案例连贯度再磨一磨。`,
        changelog: [
          `吸收 ${pGrowth} 的反差记忆钩子与低门槛收尾行动思路`,
          `吸收 ${pInsight} 的真实受众卡点现场与情绪节奏设计`,
          `吸收 ${pLogic} 的四段主线骨架和“推演数据显性标明”原则`,
          `前置记下 ${pChallenger} 揪出的三类平庸 AI 套话，留待下轮细化禁写红线`,
        ],
        contentMd: `# ${shortTitle} · 团队方案白板 (v1)

> **初版方向**：面向注重实效的读者做一份清爽锐利的「${presetLabel}」——不讲空洞大道理，直击从模糊想法到漂亮成稿的核心卡点。

## 一、核心主论点（待下轮继续打磨）
围绕「${topic}」，真正拉开差距的不是把内容写得多全，而是先借多视角碰撞锁定唯一切口，再把能照抄的步骤和明确边界讲透。

## 二、初版四段结构
1. **01 · 现场破局开篇（15%）**：直接抛出读者最常踩坑的真实瞬间，省去宏大背景寒暄。
2. **02 · 拆透失效根因（25%）**：讲明白为什么常规套路总在原地打转，立住认知反差。
3. **03 · 可照抄三步实操（40%）**：交付清晰好上手的 3 个动作与对应检查点。
4. **04 · 适用边界与小行动（20%）**：坦诚说清不适合谁，给出 5 分钟就能试的第一步。

## 三、白板待碰撞的 3 个焦点
- 开篇怎么抓人又不显得像硬广口号？
- 前后章节的案例怎么串成一条线，不让读者跳戏？
- 怎么把“说人话、别有 AI 味”变成明确可检查的禁写红线？`,
      };
      return {
        reasoning: `把 ${participants.length} 位伙伴第一轮各自的亮眼思路收拢到白板上，起草 v1 并标出 3 个最值得下一轮拌嘴打磨的分歧点。`,
        content: JSON.stringify(v1, null, 2),
      };
    }

    if (nextVersion === 2) {
      const v2 = {
        title: `${shortTitle} · 方案白板 v2`,
        summary: `经第 ${round} 轮大家直面挑刺加上 ${pLogic}×${pInsight} 搭档细化：砍掉了口号式开头、确立单一真实场景贯穿前后，并补齐了 5 分钟自检收口和禁写红线。`,
        changelog: [
          `采纳 ${pChallenger} 对 v1 的挑刺：砍掉偏广告感的开篇口号，改为真实翻车现场前后对比直接破冰`,
          `落地 ${pInsight} 与 ${pLogic} 的搭档细化：全篇死磕“同一个真实工作流场景”贯通 01~03 节，因果骨架和读者情绪转折一一对应`,
          `吸收 ${pGrowth} 的收口点子：把结尾升级为「5 分钟三项快检清单」，大幅降低尝试门槛`,
          `正式淘汰「宏大行业背景铺垫」和「无出处百分比承诺」，固化为负面禁写清单`,
        ],
        contentMd: `# ${shortTitle} · 团队方案白板 (v2 · 碰撞升级版)

> **本版变化**：从“四平八稳的好框架”磨成了“抓人又实在的执行蓝图”——单一场景贯穿到底、禁用词明明白白、收尾动作一步到位。

## 一、唯一锋利主论点（全员对齐）
把「${shortTitle}」做得出彩的诀窍，是**先让不同视角把藏着的盲区逼上台面，再用“单一真实场景前后对照 + 明确不写什么”锁死成稿质感**。

## 二、升级版四段结构（${pLogic} × ${pInsight} 联手焊牢）
1. **01 · 真实翻车现场开篇（15%）**：三句话还原一线高频卡壳瞬间（零宏大背景铺垫），迅速建立代入感。
2. **02 · 因果拆解与适用边界（25%）**：紧扣同一场景拆清旧做法卡壳的两大病灶，同时坦诚交代“轻任务不必这么重度折腾”。
3. **03 · 三步实战前后对照（40%）**：沿用同一场景展示改前 vs 改后的肉眼差距：
   - **Step 1 先立禁区**：开工前定死 3 条绝不写进去的平庸套路；
   - **Step 2 碰刺演进**：独立想透 → 直面挑错 → 吸收升级；
   - **Step 3 固化蓝图**：把共识整理成清晰结构和验收点，拿给任何工具或人都能直接开工。
4. **04 · 避坑提醒与 5 分钟自检清单（20%）**：点出 2 个常见返工坑 + 3 条随手就能勾的小自查项。

## 三、已锁死的风格与事实红线
- **明确禁写**：宏大时代背景铺垫、贩卖焦虑套话、无出处百分比承诺、高频 AI 腔（总而言之/综上所述/值得注意的是/不容忽视）。
- **事实标注**：所有推演案例一律注明「[示意场景，建议替换为亲历样本]」。`,
      };
      return {
        reasoning: `把这一轮大家的挑刺意见、${pLogic} 和 ${pInsight} 搭档细化的结构骨架，以及明确否决的旧思路合并上白板，正式推进到 v2。`,
        content: JSON.stringify(v2, null, 2),
      };
    }

    const vFinal = {
      title: `${shortTitle} · 方案白板 v${nextVersion}（定稿共识版）`,
      summary: `全员合伙人过完最后一轮压力测试并达成一致：主论点够锋利、案例一条线贯通、正反约束清晰，可直接生成最终方案文档与通用 AI 创作提示词。`,
      changelog: [
        `全员确认无逻辑断层与受众偏移，达成定稿共识`,
        `补齐各节衔接提示与篇幅节奏，确保后续无论自己写还是交给任意 AI 工具都能零歧义落地`,
        `锁死全部正反风格红线与未核实案例提醒，准备输出最终方案文档`,
      ],
      contentMd: `# ${shortTitle} · 团队方案白板 (v${nextVersion} · 全员共识终版)

> **共识确认**：${contributors.join('、')} 均已确认无实质硬伤，准备整理为最终方案文档与通用创作执行提示词。

## 一、核心定位与唯一主论点
围绕「${userPrompt.slice(0, 100)}」打造一份清爽硬核的「${presetLabel}」：用“单一高频真实场景前后对照 + 三步落地框架 + 显性禁写边界”，让读者 5 分钟看懂并立刻上手。

## 二、终版四段节奏
1. **01 · 翻车现场切入（15%）**：直接以同一场景的尴尬瞬间开篇，亮出反常识主论点。
2. **02 · 失效根因与边界（25%）**：拆清视角盲区与约束缺位，主动说明适用边界立住信任感。
3. **03 · 三步实战前后对照（40%）**：沿用同一场景展示“立禁区 → 碰刺演进 → 结构化定稿”的清晰变化与验收标准。
4. **04 · 避坑提醒与 5 分钟快检清单（20%）**：2 条防返工忠告 + 3 项随手自检动作 + 自然互动收尾。

## 三、成稿必守红线
- **必守**：先说重点、单一场景贯穿、经验推演显性标注；
- **必禁**：宏大开篇铺垫、贩卖焦虑、虚构百分比数据、AI 官腔套话。`,
    };
    return {
      reasoning: `最后一轮大家都没挑出硬伤了，把节奏衔接和成稿红线收进白板 v${nextVersion}，准备整理成最终方案文档。`,
      content: JSON.stringify(vFinal, null, 2),
    };
  }

  // B. Stage A：ROUNDTABLE_PITCH（第 1 轮围桌各自抛全局思路 — 8 独立视角 + 自定义变体，零复读）
  const persona = detectPartnerPersona(ctx.roleId, ctx.roleName, speakerIndex);
  const { collisionRank, tagline, angleIndex } = resolveCustomCollisionInfo(
    ctx,
    persona,
    speakerIndex,
  );
  const selfShort = shortPartnerName(ctx.roleName);

  if (stage === 'ROUNDTABLE_PITCH') {
    if (collisionRank > 0) {
      const profile = CUSTOM_ANGLE_PROFILES[angleIndex];
      const focusLabel = tagline || profile.angle;
      return {
        reasoning: `我是「${selfShort}」，专门从「${focusLabel}」这个差异化切口看「${topic}」，避免跟同桌伙伴撞视角，帮方案补一块独到竞争力。`,
        content: `[立场: propose]
[气泡: ${profile.pitchHook}]

我也从「${selfShort}」最关注的「${focusLabel}」补一条不一样的主线吧。聊「${topic}」这份「${presetLabel}」，除了前面大伙关心的大方向，我觉得还有一点特别决定成败：${profile.pitchLead}。

按我的经验，开局最好直接把这三处立住：
- **把「${profile.angle}」放进核心亮点**：${profile.debateAction}，别留到最后凑字数。
- **用一个直白标准替读者省心**：让对方花 10 秒扫完就知道「${shortTitle}」值不值得收藏或转发给搭档。
- **提前区分实测与推演**：拿不准的数据或样本先大方写明 \`[待核实假设]\`，后面拿到真实素材直接替换就行。`,
      };
    }

    if (persona === 'growth') {
      return {
        reasoning: `先想想「${topic}」怎么一眼抓住读者注意力，还得让对方看完顺手就想收藏转发，别写成枯燥说明书。`,
        content: `[立场: propose]
[气泡: 我觉得开头得直接甩个反差场景，结尾给个 5 分钟小动作才传得开！]

我先抛个方向吧。围绕「${topic}」做这份「${presetLabel}」，我觉得最大的坑不是内容不够全，而是讲得太平，读者滑过去根本记不住你是谁。

要是按我的路子来，我会重点抓这三件事：
- **开头直接打反差**：别铺什么行业趋势，前几句话直接把“常规做法为什么老踩坑”和“换种方式后的清爽结果”摆一起，记忆点立马立住。
- **中间留一句好转述的金句框架**：读者愿意转发往往不是因为全篇背下来了，而是记住了一句能顺口讲给朋友听的核心观点。
- **结尾收得够轻**：别喊大口号，留一个 5 分钟就能跟着试的小核对清单，收藏率和行动率都会好很多。`,
      };
    }

    if (persona === 'insight') {
      return {
        reasoning: `换位想想真正点开「${topic}」的读者此刻什么心态——大家对说教特别敏感，必须用真实的日常卡壳画面先接住他的情绪。`,
        content: `[立场: propose]
[气泡: 别急着甩框架！先把读者昨天刚经历的卡壳瞬间写活最打动人！]

先别急着上框架，咱们换位想一下真正会看「${topic}」的人此刻是什么心情——他们多半已经看过一堆正确但没用的攻略，耐心最多就五秒。

所以我觉得整套方案得把“人味”和真实画面放第一位：
- **用微距现场开场**：挑一个他昨天刚折腾过的真实尴尬瞬间直接切入，让他读完第一段就在心里嘀咕“这不就是我吗”。
- **把情绪转折排顺**：从“原来我一直卡在这儿”的恍然大悟，顺到“换个办法其实挺轻的”，别让人看完反而更焦虑。
- **少造新词、多打比方**：能用生活和大白话说清的绝不堆抽象术语；如果案例是咱们推演的，坦诚标一下 \`[待核实假设]\`，读者反而更信你。`,
      };
    }

    if (persona === 'logic') {
      return {
        reasoning: `帮大家把「${topic}」的骨架和账算清楚：四段节奏怎么分配、前后怎么不打架、事实和推演怎么切分，得从一开始就立住。`,
        content: `[立场: propose]
[气泡: 好点子得有稳骨架托着，我先把四段节奏和事实边界理清楚！]

好点子要想真正落地，骨架得先立稳。看了一圈「${topic}」和「${presetLabel}」的要求，我建议全篇只死磕一个主论点，按四段节奏稳稳推进：

- **开篇定问题（约 15%）与拆根因（约 25%）**：前两段专门把“为什么常规套路会失灵”的因果链讲死，别还没讲清病灶就急着开药方。
- **核心实操占大头（约 40%）**：浓缩成 3 个清清楚楚的步骤，每一步都写明先准备什么、怎么算做对，别让读者看完还是一头雾水。
- **结尾划边界（约 20%）**：顺手把不适用场景和容易返工的雷区交代清楚，同时严格区分真实资料和经验推演，别瞎编数据。`,
      };
    }

    if (persona === 'producer') {
      return {
        reasoning: `站在总策划的全局编排视角看「${topic}」，最怕大家各抛各的好点子最后拼成大杂烩，得先定好叙事钩子和全篇节奏起伏。`,
        content: `[立场: propose]
[气泡: 我从总策划节奏看：前 10 秒必须抛悬念，全篇只留两个记忆高潮！]

我从全盘编排和叙事节奏的角度起个头。做「${topic}」这份「${presetLabel}」，很多时候不是观点不够好，而是高潮堆得太满、节奏平得像心电图，读到一半大家就走神了。

我建议咱们把整篇当成一场有呼吸感的演出去排：
- **前 15% 只做一件事——抛强悬念钩子**：用一句出乎意料的反差结论把读者锁住，绝不急着在开头把底牌全亮完。
- **中段制造一次清晰的认知反转**：先顺着读者原本的习惯讲半步，再突然摊开真正省力的做法，阅读爽感一下就拉起来了。
- **控制每节的角色分工**：谁负责抓情绪、谁负责上干货、谁负责收行动，界限划清，避免不同段落反复说同一件事。`,
      };
    }

    if (persona === 'researcher') {
      return {
        reasoning: `从深度调研和实证角度切入「${topic}」：观点人人都会喊，真正让人愿意转发收藏的是扎实样本和一眼看懂的横向对照。`,
        content: `[立场: propose]
[气泡: 别光靠直觉讲道理！塞一组硬核横向对比样本，说服力立刻翻倍！]

我补一个调研与实证视角。围绕「${topic}」，网上泛泛而谈的心得太多了，读者看完只觉得“听起来挺对”，转头就忘——因为缺能立住脚的对比证据。

我觉得方案里必须提前预留三块硬核支撑材料：
- **拉一张主流做法横向对比表 \`[待核实假设]\`**：把常规单干、拼凑套模板和咱们推荐的做法按耗时、返工率和成稿质感摆一起对比，省掉五百字废话。
- **把一手资料和推演彻底分开**：参考文档里的实证细节优先引用，没有原始出处的经验判断一律标明 \`[待核实假设]\`，给创作者留出替换实测数据的槽位。
- **深挖一个高密度细节样本**：与其浅尝辄止举五个例子，不如把一个具体工作流拆到“输入什么 → 改了哪两句 → 结果变在哪”。`,
      };
    }

    if (persona === 'auditor') {
      return {
        reasoning: `从红队极端场景与反例压测角度先给「${topic}」排排雷：顺风怎么赢大家都会讲，真正的专业度藏在失效边界和止损底线里。`,
        content: `[立场: propose]
[气泡: 先别急着唱顺风戏！把最容易翻车的 2 个极端边界先压测出来！]

我直接上红队压测视角，专门盯着「${topic}」落地时最容易出事的暗角。很多看似漂亮的「${presetLabel}」方案，一放到真实紧张的工作节奏里就水土不服。

我建议开场就把这三道压测题摆上桌：
- **找一个最强反例打脸测试**：如果读者预算极低、时间只有半小时，或者压根没有现成素材，咱们这套打法哪一步会率先失效？
- **把隐蔽的执行成本摊开说**：千万别只报喜不报忧，诚实告诉大家哪一步最容易卡壳、卡壳时怎么快速退回到极简版本。
- **提前锁死防翻车底线**：任何无法验证的夸大效果承诺、经不起同行反问的绝对化断言，一律从初稿就拦截掉。`,
      };
    }

    if (persona === 'editor') {
      return {
        reasoning: `按终审主编的阅读体验和成稿标准审视「${topic}」：内容越扎实越要克制字数，靠删废话、炼标题和顺过渡打出专栏级锐度。`,
        content: `[立场: propose]
[气泡: 料好更要写得狠！先定好“删三成废话+结论型小标题”的成稿标准！]

我站在终审主编的角度提前定一下成稿的阅读质感。看「${topic}」这个题，大家等会儿肯定会贡献一堆好想法，但我最怕最后收口时舍不得删，写成一份又长又闷的“大百科”。

为了保证成品拿出去真能打，我提三条编辑部铁规：
- **所有小标题必须是带观点的短结论**：禁止“背景介绍、方法分析”这种无效标题，让滑屏读者光扫小标题就能抓住整篇灵魂。
- **删掉 30% 温吞水连接句**：每一段第一句直接抛判断，后面只跟画面或动作，拒绝一二三公文腔和堆砌形容词。
- **打磨段与段之间的“顺滑钩子”**：上一节末尾留一个小问号，下一节第一句刚好接住，让读者不知不觉一口气读到底。`,
      };
    }

    // challenger
    return {
      reasoning: `先反着想一想：如果随便找个普通 AI 直接写「${topic}」会写出什么无聊东西？把那些俗套全反向砍掉，锐度就出来了。`,
      content: `[立场: propose]
[气泡: 先别想着往里加料，把最俗的三类 AI 套话一刀砍掉就赢一半！]

我反着来提个思路：做「${topic}」，决定成稿出不出彩的往往不是往里塞了多少料，而是咱们敢不敢先把最俗的套路一刀砍掉。

我建议咱们开局先定三条死规矩：
- **彻底删掉宏大开篇**：凡是“在当今高速发展的时代”这种起手式，不管谁写出来我都直接划掉，太浪费前几秒注意力。
- **敢于挑明“不适合谁”**：别试图一篇讨好小白和专家，选准一线实干者讲透一个切面，再大方说出什么情况下不必这么折腾。
- **把“明确不写什么”留进最终文档**：把咱们否掉的平庸角度和假大空口吻白纸黑字写进禁区，后面无论谁动笔都不会走偏。`,
    };
  }

  // C. Stage B：ROUNDTABLE_DEBATE（第 2..N 轮真实互点名、拌嘴、接茬、结对细化 — 8 独立视角 + 自定义变体）
  const findPeerByPersona = (target: PartnerPersona, fallbackIdx: number) => {
    const matched = peers.find((p, i) => detectPartnerPersona(p.roleId, p.roleName, i) === target);
    return matched || peers[fallbackIdx % Math.max(1, peers.length)] || participants[0];
  };

  // 第 3 轮及以后：全员按各自鲜明性格把最后一道关，零复读并自然收敛至共识 align
  if (round >= 3) {
    const ver = ctx.currentProposalVersion ?? 2;
    const recentPeer = ctx.recentPeerUtterances?.at(-1);
    const targetName = recentPeer
      ? shortPartnerName(recentPeer.roleName)
      : shortPartnerName(peers[0]?.roleName || '大伙');
    const isAlign = speakerIndex > 0;
    const stance = isAlign ? 'align' : 'build_on';

    if (collisionRank > 0) {
      const profile = CUSTOM_ANGLE_PROFILES[angleIndex];
      const focusLabel = tagline || profile.angle;
      return {
        reasoning: `我是「${selfShort}」，按「${focusLabel}」的最后一道标准过完白板 v${ver}，确认已经到位，不再空转。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: ${profile.closeHook}]

我从「${selfShort} · ${focusLabel}」的角度把 v${ver} 最后扫了一遍。${
          isAlign
            ? `同意${targetName}的收口，我关注的「${profile.angle}」已经落得很扎实了，举手赞成定稿！`
            : `跟${targetName}顺手补最后一条微调：把「${profile.angle}」那句再拎亮一点，整份白板就可以直接交卷。`
        }

- ${profile.debateAction}已经和主线自然融合；
- 面向「${presetLabel}」的读者的最后一点顾虑也打消干净了。`,
      };
    }

    if (persona === 'growth') {
      return {
        reasoning: `再盯一遍白板 v${ver} 的传播抓手和收尾转化，标题张力与 5 分钟小自检都够利落了，顺手点个细节就可以收口。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: v${ver} 的反差开篇和收尾清单都挺有爆相，我这边拍板没问题了！]

刚把 v${ver} 过了一遍传播体感，头尾这俩最影响转发的地方现在很稳了。${
          isAlign
            ? `同意${targetName}的收口，我觉得可以直接出最终方案文档。`
            : `顺着${targetName}的节奏，我就提一个小建议：标题里直接留出「${shortTitle}」的痛点关键词，别太隐晦，这样读者一眼就能扫中。`
        }

- 首屏反差问句抓人又不显广告腔，点击和完读都占优势；
- 结尾的 5 分钟小核对清单足够轻，读完顺手就能收藏试一把。`,
      };
    }

    if (persona === 'insight') {
      return {
        reasoning: `从头到尾站在读者情绪线上试读了一遍白板 v${ver}，单一场景从开篇贯通到实战非常顺滑，提醒留好亲历案例替换位即可。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: 顺着读者心态试读完 v${ver} 特别顺，留好亲历案例替换位就齐活！]

我刚替读者完整试读了一遍 v${ver}，情绪一路顺下来完全没跳戏。${
          isAlign
            ? `接一下${targetName}，用户体感这块我完全放心，赞成直接定稿！`
            : `跟${targetName}碰最后一句提醒：方案里记得显性标出哪一段适合创作者替换成自己的亲历小故事，加上真实质感会更打动人。`
        }

- 从吐槽卡点过渡到三步改造很柔和，读者不会产生被说教的逆反心；
- 通篇大白话讲场景，零门槛就能看进眼里。`,
      };
    }

    if (persona === 'logic') {
      return {
        reasoning: `核对白板 v${ver} 的章节篇幅、因果衔接和事实边界，全部咬合自洽，没有自相矛盾的遗留点。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: v${ver} 前后因果和事实边界全对上账了，结构稳当可以收口！]

我把 v${ver} 的主线逻辑、各节篇幅和事实标注最后核了一遍账，没有任何前后打架的地方。${
          isAlign
            ? `支持${targetName}，骨架和实操验收点都焊牢了，直接整理成最终文档吧。`
            : `在${targetName}收口前我就补一个过渡细节：第 3 节切进避坑清单那句稍微收紧一点，让节奏保持利落。`
        }

- 四段配比均衡，每一步操作都有清晰的完成标准；
- 推演示例与真实背景边界切分干净，拿给任何工具或人执笔都不易跑偏。`,
      };
    }

    if (persona === 'producer') {
      return {
        reasoning: `把白板 v${ver} 当完整节目单顺了一遍节奏：前 15% 悬念够快、中段反转有落差、结尾收得干脆，可以喊卡定稿。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: v${ver} 全篇节拍和高潮起伏都卡准了，总策划这边绿灯放行！]

刚按整场叙事节拍把 v${ver} 默读了一遍，起承转合的呼吸感非常舒服，没有拖沓段也没有抢戏支线。${
          isAlign
            ? `接住${targetName}的收口，全篇节奏稳了，我这边直接给绿灯定稿！`
            : `和${targetName}最后确认一个小节拍：开篇痛点控制在 3 句话以内立刻进反转，整篇张力最足。`
        }

- 四段篇幅黄金配比落得非常准，从头到尾紧扣同一根主轴；
- 前后呼应完整，收尾顺手把开头的悬念扣死。`,
      };
    }

    if (persona === 'researcher') {
      return {
        reasoning: `复查白板 v${ver} 的证据链、样本对照和待核实标注：零虚构数据，引用与推演边界清晰，调研视角完全过关。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: v${ver} 证据口径干净、推演全标了待核实，调研这关放心通过！]

我把 v${ver} 里所有案例依据和对比表述逐条核了一遍，没有一处硬编数字或站不住脚的论断。${
          isAlign
            ? `认同${targetName}，事实底座和对比样本都站得住，赞成直接出终稿。`
            : `补${targetName}最后一句调研提示：成稿前如果有现成实测数据，直接填进预留的对照槽位，说服力还能再上一档。`
        }

- 横向对照维度清晰，读者一眼就能看懂优劣取舍；
- 背景参考与经验推演边界分明，经得起同行细查。`,
      };
    }

    if (persona === 'auditor') {
      return {
        reasoning: `再给白板 v${ver} 跑了一遍极端边界与止损复检：失效条件、降级方案和禁写清单全补齐了，没有高危漏洞。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: 极端边界和降级止损都补齐了，红队压测零高危项，放行定稿！]

刚把 v${ver} 又拉回极端场景压测了一圈：之前担心的“不适合谁没交代”“卡半路没退路”全都有了明确兜底。${
          isAlign
            ? `跟${targetName}站一边，高危漏洞全清零了，没必要再扣细枝末节，同意定稿！`
            : `提醒${targetName}和大家最后守住一条：别在成稿时为了显得厉害又把夸大承诺偷偷加回来。`
        }

- 适用前提与反例边界交代坦诚，不怕挑剔读者找茬；
- 止损底线白纸黑字写死，执行容错率够高。`,
      };
    }

    if (persona === 'editor') {
      return {
        reasoning: `以终审主编视角做最后一轮文本锐度与可读性体检：小标题够劲、段间衔接顺滑、废话清零，已经达到发稿水准。`,
        content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: 标题锐度和段间节奏都磨亮了，终审主编签字准备出最终文档！]

按编辑部发稿标准过完 v${ver}，文字密度、小标题辨识度和过渡顺滑度都在线，读起来完全没有 AI 拼接味。${
          isAlign
            ? `赞同${targetName}，我这边正式签字放行，直接编译最终方案文档！`
            : `在${targetName}拍板前我就提一句文案微调：结尾最后一句收得再短一点，留点余韵更像专栏好稿。`
        }

- 每个小节第一句直接亮态度，扫读和精读都很痛快；
- 禁用套话清单明确可执行，交给任何创作者都能稳出高水准。`,
      };
    }

    // challenger
    return {
      reasoning: `拿挑刺放大镜把白板 v${ver} 最后扫了一遍，之前挑出的话术软肋和禁用词全堵死了，没必要为了杠而拖延，干脆拍板同意定稿。`,
      content: `[立场: ${stance}]
[回应: ${targetName}]
[气泡: 最后把 v${ver} 从头刮了一遍，虚话套话全砍干净了，同意定稿！]

实话实说，刚拿挑刺的眼光把 v${ver} 从头刮了一遍——之前我最烦的宏大铺垫、营销口号和模糊禁区全都改利索了，这回真挑不出硬伤。${
        isAlign
          ? `${targetName}说得在理，我举手同意定稿，不用再空转浪费大家时间了！`
          : `和${targetName}最后对齐一条底线：成稿千万别再冒出“总而言之、值得注意的是”这类偷懒连接词，其余完全过关。`
      }

- 反例和“不适合谁”都敢摆上台面，专业度立得住；
- 负面禁写清单够具体，能稳稳拦住写稿时滑回平庸套路。`,
    };
  }

  // 第 2 轮（核心拌嘴 + 接茬 + 双人结对协调 — 8 独立视角 + 自定义变体）
  if (collisionRank > 0) {
    const profile = CUSTOM_ANGLE_PROFILES[angleIndex];
    const focusLabel = tagline || profile.angle;
    const recentPeer = ctx.recentPeerUtterances?.at(-1);
    const target =
      recentPeer || peers[speakerIndex % Math.max(1, peers.length)] || participants[0];
    const tName = shortPartnerName(target.roleName);
    const stance = angleIndex % 2 === 0 ? 'build_on' : 'challenge';

    return {
      reasoning: `我是「${selfShort}」，刚听完 ${tName} 的讨论，准备从「${focusLabel}」给白板 v1 补上大家还没顾及到的那一刀。`,
      content: `[立场: ${stance}]
[回应: ${tName}]
[气泡: @${tName} ${profile.debateHook}]

接一下${tName}刚才聊的，方向我挺认可，不过站在「${selfShort} · ${focusLabel}」的视角，我觉得白板 v1 升级到 v2 前还得顺手补两处细节：

- **直接补强「${profile.angle}」**：${profile.debateAction}，让「${shortTitle}」既有好观点又真好落地。
- **避开眼高手低的空话**：对照前面定下的单一场景，把读者最可能卡顿的那一秒顺手抹平，成稿质感会立刻稳一大截。`,
    };
  }

  if (persona === 'challenger') {
    const target = findPeerByPersona('growth', 0);
    const tName = shortPartnerName(target.roleName);
    return {
      reasoning: `看了一遍白板 v1，${tName} 的传播切口方向挺活，但措辞还是有点软、偏推广口号，得直接点出来砍掉，逼出更锋利的真实对比开篇。`,
      content: `[立场: challenge]
[回应: ${tName}]
[气泡: @${tName} v1 开头还是有点像广告词，直接拿真实翻车对比破冰更狠！]

${tName}，我得先泼盆冷水——刚看白板 v1，你那个“打记忆点”的意图我懂，但落地成现在的开头还是有点软，带了点推广话术味，懂行的读者一眼就起防备心。

我建议这轮直接动两刀：
- **把口号式开头全删了**：别先夸方法多好，直接用三句话还原一次“闷头干半天结果全得重来”的真实尴尬对比，读者一下就被钉住了。
- **把禁写词写到明面上**：光说“别有 AI 味”根本不管用，直接把“总而言之、值得注意的是、宏大背景铺垫、无来源百分比”写进白板禁区，彻底封死。`,
    };
  }

  if (persona === 'insight') {
    const target = findPeerByPersona('challenger', 0);
    const tName = shortPartnerName(target.roleName);
    return {
      reasoning: `完全赞成 ${tName} 砍掉广告口号，但光把痛点戳痛还不够，还得用同一个真实工作流场景把前后的情绪和解法串起来，不然读者容易泄气。`,
      content: `[立场: build_on]
[回应: ${tName}]
[气泡: 接一下 @${tName}，砍掉虚话我举双手赞成，再拿同一场景串到底就绝了！]

接一下${tName}刚才说的，砍掉广告话术我举双手赞成！不过我也补个用户视角的小担心：如果开头把翻车痛点写得太扎心，后面又东拉西扯换了好几个新例子，读者很容易看累跳戏。

我觉得顺着你这刀再往前推半步效果最好：
- **死磕同一个真实场景贯通 01~03 节**：开篇讲这个场景下常规办法怎么卡死，中间原封不动拿同一个场景展示三步改完后的样子，前后反差肉眼可见。
- **让读者觉得“我五分钟也能试”**：改造步骤别写得高不可攀，把每一步最让人头疼的心理阻力顺手拆掉，看完自然会想收藏动手。`,
    };
  }

  if (persona === 'logic') {
    const target = findPeerByPersona('insight', 1);
    const tName = shortPartnerName(target.roleName);
    return {
      reasoning: `${tName} 提的“同一个真实场景贯穿 01~03 节”太对味了！但想写得不拖沓必须配清楚的因果对照骨架，我直接拉 ${tName} 搭档把第 2~3 节焊牢。`,
      content: `[立场: coordinate]
[回应: ${tName}]
[气泡: @${tName} 这个单场景主意太赞，咱俩搭档把 2~3 节因果和体验焊死！]
[协调: ${selfShort}负责把单一场景拆成“旧做法卡点 → 改造步骤 → 验收标准”的三步骨架并补齐适用边界，${tName}负责填入每一步对应的用户真实心理转折与具体画面台词，共同合并进白板 v2。]

${tName}这个“单一场景贯穿到底”的点子太扎实了！不过要防止写成流水账，结构得卡准——咱俩干脆直接搭档把中间两节焊死吧：

- **我来搭骨架**：顺着同一个场景把第 2 节的两大病灶和适用边界理清，第 3 节统一按“先准备啥 → 怎么做 → 做到啥样算过关”排齐。
- **你来填血肉**：你帮着把每一步读者心里最真实的卡壳吐槽和恍然大悟的瞬间补进去，咱俩合完直接推上白板 v2。`,
    };
  }

  if (persona === 'producer') {
    const target = findPeerByPersona('logic', 1);
    const tName = shortPartnerName(target.roleName);
    return {
      reasoning: `顺着 ${tName} 理出来的骨架盯一下整篇节奏——现在料越加越足，如果不帮大家卡准篇幅配比和开篇悬念点，v2 很容易发胖拖节奏。`,
      content: `[立场: build_on]
[回应: ${tName}]
[气泡: 顺着 @${tName} 的架子卡一下节奏：第 1 节压缩到 3 句进反转最爽！]

刚顺着${tName}搭的骨架把整篇的阅读时长估算了一遍，大方向特别扎实，但为了不让 v2 越改越长，我替大家把节奏卡死两处：

- **压缩开篇、提前反转**：把 01 节压在 15% 以内，三句话扔完翻车画面立刻切进认知反差，绝不在开头拖拍子。
- **全篇只留两个记忆高潮**：第一个落在“拆透常规套路为啥白忙活”，第二个落在“同一场景改前改后对照”，其余铺垫全给这两处让路。`,
    };
  }

  if (persona === 'researcher') {
    const target = findPeerByPersona('producer', 2);
    const tName = shortPartnerName(target.roleName);
    return {
      reasoning: `节奏和反转都立住了，但想让 v2 在同行眼里真正有说服力，必须把对比维度和证据出处补进中间两节，别让反转显得空口无凭。`,
      content: `[立场: coordinate]
[回应: ${tName}]
[气泡: @${tName} 节奏排得很顺，我来往反转段补一组硬核对比样本托底！]
[协调: ${selfShort}负责为反转段整理“常规做法 vs 新打法”的 3 维对照证据卡并标清待核实样本槽位，配合${tName}的节奏节点嵌入白板 v2。]

${tName}把两个高潮节点卡得很准！不过要让第二个“前后对照高潮”真正砸出响声，光靠嘴讲还不够，得有看得见的横向样本托着：

- **补一张三栏对照速览**：把“老做法卡点 / 新打法动作 / 肉眼可见结果差异”拉齐对比，读者扫三秒就服气。
- **标死证据来源与替换槽**：参考材料里有的事实直接挂钩，推演示例全部注清 \`[待核实假设]\`，后续想填真实实测数据一秒就能对号入座。`,
    };
  }

  if (persona === 'auditor') {
    const target = findPeerByPersona('researcher', 2);
    const tName = shortPartnerName(target.roleName);
    return {
      reasoning: `大家都越聊越顺手了，我故意站在反对派立场给 v1 到 v2 泼一瓢清醒剂：如果不交代极端失效边界和半路止损法，真读者一踩坑就会骂方案纸上谈兵。`,
      content: `[立场: challenge]
[回应: ${tName}]
[气泡: @${tName} 对照表很漂亮，但极端资源不足时怎么防翻车必须写明白！]

${tName}补的对照表确实有说服力，不过我得唱句反调：现在 v1 到 v2 看着太像“一切顺利时的理想剧本”了——万一读者手里既没时间又缺参考资料，照着三步走卡在半路怎么办？

我要求在 v2 里强制塞进两道压测补丁：
- **写死“什么时候别用这套”**：比如 300 字随手快讯或纯个人日记，没必要大动干戈，敢划清失效边界反而显得咱们专业靠谱。
- **给卡壳场景配个 2 分钟降级招**：如果读者某一步找不到真实案例，直接给出最小可用替代写法，保证不烂尾。`,
    };
  }

  if (persona === 'editor') {
    const target = findPeerByPersona('auditor', 3);
    const tName = shortPartnerName(target.roleName);
    return {
      reasoning: `${tName} 提的防翻车补丁很有必要，但我得替读者守住文字轻盈度——不能因为加补丁就把文章写得像法律免责条款，要靠精炼措辞和带钩子的小标题收束。`,
      content: `[立场: build_on]
[回应: ${tName}]
[气泡: 接 @${tName}，边界补丁得加，但用 2 句短大白话写，千万别像免责声明！]

${tName}提醒补“不适用边界”太及时了，不过从终审主编的阅读体感看，这块千万别写成冷冰冰的免责条款，不然刚提起来的兴致一下就凉了。

我来把白板 v2 的文字锐度顺手提两档：
- **把所有小节名改成带冲突感的短结论**：删掉平淡的名词标签，让读者光看目录就能顺着滑到底。
- **大刀砍掉 20% 重复解释**：每一处防翻车提醒压成一句干脆大白话，既留足诚意又绝不拖垮阅读爽感。`,
    };
  }

  // growth 第 2 轮接茬升级收口
  const target = findPeerByPersona('logic', 2);
  const tName = shortPartnerName(target.roleName);
  const challengerPeer = findPeerByPersona('challenger', 0);
  const challengerName = shortPartnerName(challengerPeer.roleName);
  return {
    reasoning: `${challengerName} 把开头话术味砍完确实利落多了，加上 ${tName} 搭档焊牢的单一场景骨架，我顺着把收尾改造成 5 分钟就能勾完的小自检，v2 就很有爆相了。`,
    content: `[立场: build_on]
[回应: ${tName}]
[气泡: ${challengerName}这刀砍得解气！顺着 @${tName} 的架子我把结尾磨成 5 分钟快检！]

服了，${challengerName}刚才那一刀砍掉话术味之后整篇利落太多了！而且顺着${tName}你们刚搭好的单一场景对照架子，我把头尾两处再顺手打磨一下，白板就能直接升级 v2：

- **首屏换成一个扎心反差问句**：不喊口号，但照样有让人停下来点开看的劲儿，还保留一线过来人的克制感。
- **结尾落地成「5 分钟三项自检清单」**：把空泛的“赶紧行动吧”换成 3 条今天就能随手勾选的小动作，读者看完顺手就收藏转给团队了。`,
  };
}

/**
 * 流式模拟生成器：分段逐块吐出 reasoning_delta 与 text_delta，呈现真实的流式思考观感。
 */
export async function* streamDemoSimulator(
  req: UnifiedTurnRequest,
  signal?: AbortSignal,
): AsyncIterable<UnifiedStreamChunk> {
  const startedAt = Date.now();
  const { reasoning, content } = buildDemoResponse(req);
  const isFastTest = process.env.NODE_ENV === 'test' || process.env.DEMO_FAST === '1';

  const emitChunks = async function* (
    text: string,
    type: 'reasoning_delta' | 'text_delta',
    chunkSize: number,
    delayMs: number,
  ): AsyncIterable<UnifiedStreamChunk> {
    for (let i = 0; i < text.length; i += chunkSize) {
      if (signal?.aborted) {
        yield { type: 'error', code: 'ABORTED', message: '演示流已中止', retryable: false };
        return;
      }
      const slice = text.slice(i, i + chunkSize);
      yield { type, text: slice };
      if (!isFastTest && delayMs > 0) {
        await sleepWithAbort(delayMs, signal);
      }
    }
  };

  if (reasoning) {
    yield* emitChunks(reasoning, 'reasoning_delta', 18, 18);
  }
  if (content) {
    yield* emitChunks(content, 'text_delta', 28, 14);
  }

  const promptText = req.messages.map((m) => m.content).join('\n');
  const promptTokens = estimateTokens(promptText);
  const reasoningTokens = estimateTokens(reasoning);
  const completionTokens = estimateTokens(content);

  yield {
    type: 'usage',
    usage: {
      promptTokens,
      completionTokens,
      reasoningTokens,
      cachedTokens: 0,
      estimatedCostUsd: 0,
      latencyMs: Date.now() - startedAt,
    },
  };
}
