/**
 * 纯前端零 Token 消耗的 60fps 自主生态模式引擎 (Autonomous Life Engine)
 *
 * - 当房间未在真实发言且 autonomousLifeEnabled === true 时，自然驱动全员日常生活：
 *   typing（电脑工位打字 + 屏幕暖光）、walking（工作室溜达）、huddle（2~3 人圆桌/白板凑头聊点子）、
 *   coffee（咖啡角端杯歇会儿）、whiteboard（白板前理思路）；
 * - 100% 尊重用户亲手拎起拖拽的安排（放下后锁定该分区 18 秒再平滑恢复自主活动）；
 * - 放下到另一位小伙伴身边时自动触发萌系双人打招呼冒泡彩蛋！
 */

import {
  STUDIO_ZONES,
  pickZoneSlot,
  type StudioZoneId,
} from './studioZones';

export type AutonomousActivity =
  | 'typing'
  | 'walking'
  | 'huddle'
  | 'coffee'
  | 'whiteboard'
  | 'idle';

export interface LivingActorAgent {
  roleId: string;
  zone: StudioZoneId;
  slotIndex: number;
  xPct: number;
  yPct: number;
  facing: 'left' | 'right';
  activity: AutonomousActivity;
  bubble?: string;
  bubbleUntil?: number;
  /** 用户亲手拖拽落位后的锁定期（默认 18s 内不被自主引擎拉走） */
  manualLockUntil?: number;
  nextActionAt: number;
  partnerRoleId?: string;
}

export const MANUAL_DROP_LOCK_MS = 18_000;

const TYPING_BUBBLES = [
  '⌨️ 查个参考案例',
  '📝 记个刚冒出的点子',
  '🔍 翻翻最近的行业数据',
  '✨ 刚想到一个新切入点',
  '💻 整理一下大纲草稿',
  '📊 对比几组用户反馈',
  '🗂️ 归类一下核心素材',
  '🧩 把零散想法串起来',
  '📌 标出几个关键节点',
  '📖 翻篇同类爆款复盘',
  '⚡ 顺手理一版备选标题',
  '🖋️ 润色一下开场金句',
];

const COFFEE_BUBBLES = [
  '☕ 续杯热拿铁',
  '🌿 窗外阳光真舒服',
  '🥐 歇两分钟脑子更灵光',
  '💭 放空一会儿找灵感',
  '🫖 闻到咖啡香味啦',
  '🍊 剥颗橘子提提神',
  '🌤️ 午后微风挺惬意',
  '🎵 哼段小曲松口气',
  '🍵 泡杯清茶换换脑子',
  '🫧 伸个懒腰再开工',
  '✨ 灵感往往在歇脚时冒出来',
  '🍪 配块小饼干刚刚好',
];

const WHITEBOARD_BUBBLES = [
  '📌 把几个想法连起来看看',
  '✏️ 画个小草图理一理',
  '💡 这个主线挺顺的',
  '🗺️ 补一条关键路径',
  '🎯 先把核心卖点圈出来',
  '🔀 换个顺序好像更丝滑',
  '📐 对齐一下前后逻辑',
  '🌟 这里加个记忆点不错',
  '🧱 拆成三步更清晰',
  '🔗 前后呼应上就稳了',
  '🖍️ 标红最容易踩坑的地方',
  '👀 退后两步看看整体节奏',
];

const HUDDLE_DIALOGUES: Array<[string, string]> = [
  ['刚刚想到个挺妙的切入点～', '展开说说？感觉可以更敢一点！'],
  ['这个开头好像还能再脆一点', '同意，加个反常识案例试试？'],
  ['等会儿顺手去泡杯咖啡？', '带我一杯冰燕麦拿铁！'],
  ['我刚查到一组挺有意思的数据', '发我看看，正好能放白板上'],
  ['这版节奏比刚才顺太多了', '是啊，再补个落脚点就稳了'],
  ['你觉得这段观众会买账吗？', '挺真实，再具体两句更有画面感'],
  ['刚才那条反例提醒很及时', '咱提前把退路写明白就不怕翻车'],
  ['要不要把案例提到前 30 秒？', '好主意，一上来就能留住人！'],
  ['这块细节我待会儿帮你核一遍', '太稳了，核完咱就能定稿'],
  ['标题里放个具体数字怎么样？', '比空泛形容词抓人多了！'],
  ['我觉得收尾可以再留个互动问题', '顺手引导大家评论区接龙～'],
  ['这回大家配合默契了不少呀', '嗯！各看一块省心太多了'],
];

export const PICKUP_BUBBLES = [
  '诶诶诶～',
  '放我去哪儿呀？',
  '哇，飞起来啦！',
  '轻轻放我下来哦～',
];

const DROP_ZONE_REACTIONS: Record<StudioZoneId, string[]> = {
  desk: ['⌨️ 好嘞，来工位查点资料', '💻 开工！敲几行思路', '📝 马上把这段补齐'],
  table: ['🪑 坐下准备开聊！', '👋 大家随时可以开始～', '💡 来围桌碰碰火花'],
  whiteboard: ['✏️ 站白板前理理重点', '📌 我来画下整体脉络', '🎯 先把主线写清楚'],
  lounge: ['☕ 歇会儿，喝杯热咖啡～', '🌿 这边晒太阳真舒服！', '💭 端杯咖啡换换脑子'],
};

function pickRandom<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

/** 挑一句当前全屋尚未被其他小人占用的短句，彻底杜绝两人同时冒同一句文案 */
function pickUniqueBubble(pool: string[], usedBubbles: Set<string>): string {
  const fresh = pool.filter((line) => !usedBubbles.has(line));
  const chosen = fresh.length > 0 ? pickRandom(fresh) : pickRandom(pool);
  usedBubbles.add(chosen);
  return chosen;
}

/** 收集当前全屋处于活跃期的气泡文案集合 */
function collectActiveBubbles(
  agents: Record<string, LivingActorAgent>,
  nowMs: number,
  excludeRoleId?: string,
): Set<string> {
  const used = new Set<string>();
  for (const agent of Object.values(agents)) {
    if (excludeRoleId && agent.roleId === excludeRoleId) continue;
    if (agent.bubble && (!agent.bubbleUntil || agent.bubbleUntil > nowMs)) {
      used.add(agent.bubble);
    }
  }
  return used;
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

/** 找出某个分区当前未被占用的第一个槽位索引 */
function findFreeSlotIndex(
  agents: Record<string, LivingActorAgent>,
  zone: StudioZoneId,
  excludeRoleId: string,
): number {
  const used = new Set<number>();
  for (const agent of Object.values(agents)) {
    if (agent.roleId !== excludeRoleId && agent.zone === zone) {
      used.add(agent.slotIndex);
    }
  }
  const slotCount = STUDIO_ZONES[zone].slots.length;
  for (let i = 0; i < slotCount; i += 1) {
    if (!used.has(i)) return i;
  }
  return Math.floor(Math.random() * slotCount);
}

/** 初始化一屋子鲜活错落分布的小人（1~16 人优先铺满中央宽敞阳光地板与 4 大安全区，零重合） */
export function createInitialLivingAgents(
  roleIds: string[],
  nowMs = Date.now(),
): Record<string, LivingActorAgent> {
  const result: Record<string, LivingActorAgent> = {};
  const starterPlan: Array<{ zone: StudioZoneId; activity: AutonomousActivity }> = [
    { zone: 'desk', activity: 'typing' },
    { zone: 'table', activity: 'idle' },
    { zone: 'whiteboard', activity: 'whiteboard' },
    { zone: 'lounge', activity: 'coffee' },
    { zone: 'table', activity: 'idle' },
    { zone: 'table', activity: 'idle' },
    { zone: 'whiteboard', activity: 'whiteboard' },
    { zone: 'desk', activity: 'typing' },
    { zone: 'table', activity: 'idle' },
    { zone: 'table', activity: 'idle' },
    { zone: 'lounge', activity: 'coffee' },
    { zone: 'table', activity: 'idle' },
    { zone: 'whiteboard', activity: 'whiteboard' },
    { zone: 'desk', activity: 'typing' },
    { zone: 'table', activity: 'idle' },
    { zone: 'table', activity: 'idle' },
  ];

  const usedBubbles = new Set<string>();

  roleIds.forEach((roleId, idx) => {
    const plan = starterPlan[idx % starterPlan.length];
    const slotIndex = findFreeSlotIndex(result, plan.zone, roleId);
    const slot = pickZoneSlot(plan.zone, slotIndex);
    // 初始最多仅给 2 位彼此远离的小人带起始气泡，且文案严格去重
    const bubble =
      idx === 0
        ? pickUniqueBubble(TYPING_BUBBLES, usedBubbles)
        : idx === 3
          ? pickUniqueBubble(COFFEE_BUBBLES, usedBubbles)
          : undefined;
    result[roleId] = {
      roleId,
      zone: plan.zone,
      slotIndex,
      xPct: slot.xPct,
      yPct: slot.yPct,
      facing: slot.facing,
      activity: plan.activity,
      bubble,
      bubbleUntil: bubble ? nowMs + 4200 : undefined,
      nextActionAt: nowMs + randomBetween(4500, 10500) + idx * 1400,
    };
  });

  return result;
}

/** 同步参会名单增删（新增小人优先挑当前最不拥挤的区域安全入场，已存在小人保留当前状态） */
export function reconcileLivingAgents(
  current: Record<string, LivingActorAgent>,
  roleIds: string[],
  nowMs = Date.now(),
): Record<string, LivingActorAgent> {
  const next: Record<string, LivingActorAgent> = {};
  const activityByZone: Record<StudioZoneId, AutonomousActivity> = {
    desk: 'typing',
    table: 'idle',
    lounge: 'coffee',
    whiteboard: 'whiteboard',
  };
  const zoneOrder: StudioZoneId[] = ['table', 'desk', 'lounge', 'whiteboard'];

  // 先保留已有成员，确保先占住原槽位不被新成员抢占
  for (const roleId of roleIds) {
    if (current[roleId]) {
      next[roleId] = current[roleId];
    }
  }

  roleIds.forEach((roleId, idx) => {
    if (next[roleId]) return;

    // 优先找仍有空槽且负载比例最低的区域，避免 8~16 人拉人时扎堆
    const counts: Record<StudioZoneId, number> = {
      desk: 0,
      table: 0,
      lounge: 0,
      whiteboard: 0,
    };
    for (const agent of Object.values(next)) {
      counts[agent.zone] += 1;
    }

    let chosenZone: StudioZoneId = zoneOrder[idx % zoneOrder.length];
    let bestRatio = Number.POSITIVE_INFINITY;
    for (const z of zoneOrder) {
      const cap = STUDIO_ZONES[z].slots.length;
      const ratio = counts[z] / cap;
      if (ratio < bestRatio) {
        bestRatio = ratio;
        chosenZone = z;
      }
    }

    const slotIndex = findFreeSlotIndex(next, chosenZone, roleId);
    const slot = pickZoneSlot(chosenZone, slotIndex);
    next[roleId] = {
      roleId,
      zone: chosenZone,
      slotIndex,
      xPct: slot.xPct,
      yPct: slot.yPct,
      facing: slot.facing,
      activity: activityByZone[chosenZone],
      bubble: '👋 我来啦！',
      bubbleUntil: nowMs + 2800,
      nextActionAt: nowMs + randomBetween(5500, 11500),
    };
  });

  return next;
}

/** 推进一次自主生态节拍（纯函数，不修改原对象） */
export function tickAutonomousLife(
  current: Record<string, LivingActorAgent>,
  roleIds: string[],
  nowMs = Date.now(),
): Record<string, LivingActorAgent> {
  const next: Record<string, LivingActorAgent> = {};
  for (const roleId of roleIds) {
    const prev = current[roleId];
    if (!prev) continue;
    // 清理过期气泡
    const keepBubble = prev.bubble && prev.bubbleUntil && prev.bubbleUntil > nowMs;
    next[roleId] = keepBubble
      ? { ...prev }
      : { ...prev, bubble: undefined, bubbleUntil: undefined };
  }

  const touched = new Set<string>();
  const usedBubbles = collectActiveBubbles(next, nowMs);

  for (const roleId of roleIds) {
    if (touched.has(roleId)) continue;
    const agent = next[roleId];
    if (!agent) continue;

    // 尊重用户手动拖拽安排：锁定期间不拉走，只偶尔冒贴合当前分区的去重可爱小气泡
    if (agent.manualLockUntil && agent.manualLockUntil > nowMs) {
      if (!agent.bubble && Math.random() < 0.14) {
        const pool =
          agent.activity === 'typing'
            ? TYPING_BUBBLES
            : agent.activity === 'coffee'
              ? COFFEE_BUBBLES
              : agent.activity === 'whiteboard'
                ? WHITEBOARD_BUBBLES
                : null;
        if (pool) {
          next[roleId] = {
            ...agent,
            bubble: pickUniqueBubble(pool, usedBubbles),
            bubbleUntil: nowMs + 3400,
          };
        }
      }
      continue;
    }

    if (nowMs < agent.nextActionAt) continue;

    // 决定下一个自然生活行为
    const roll = Math.random();

    // 1) 24% 概率邀请另一位未锁定伙伴发起圆桌/咖啡区双人轻聊 (huddle)
    if (roll < 0.24 && roleIds.length >= 2) {
      const candidates = roleIds.filter((otherId) => {
        if (otherId === roleId || touched.has(otherId)) return false;
        const other = next[otherId];
        if (!other) return false;
        if (other.manualLockUntil && other.manualLockUntil > nowMs) return false;
        return true;
      });

      if (candidates.length > 0) {
        const partnerId = pickRandom(candidates);
        const huddleZone: StudioZoneId = Math.random() < 0.72 ? 'table' : 'lounge';
        const slotAIdx = huddleZone === 'lounge' ? 0 : 0;
        const slotBIdx = huddleZone === 'lounge' ? 1 : 2;
        const slotA = pickZoneSlot(huddleZone, slotAIdx);
        const slotB = pickZoneSlot(huddleZone, slotBIdx);
        const freshPairs = HUDDLE_DIALOGUES.filter(
          ([a, b]) => !usedBubbles.has(a) && !usedBubbles.has(b),
        );
        const [lineA, lineB] = pickRandom(
          freshPairs.length > 0 ? freshPairs : HUDDLE_DIALOGUES,
        );
        usedBubbles.add(lineA);
        usedBubbles.add(lineB);
        const duration = randomBetween(8500, 13000);

        next[roleId] = {
          ...agent,
          zone: huddleZone,
          slotIndex: slotAIdx,
          xPct: slotA.xPct,
          yPct: slotA.yPct,
          facing: slotA.xPct <= slotB.xPct ? 'right' : 'left',
          activity: 'huddle',
          partnerRoleId: partnerId,
          bubble: lineA,
          bubbleUntil: nowMs + 4200,
          nextActionAt: nowMs + duration,
        };

        next[partnerId] = {
          ...next[partnerId],
          zone: huddleZone,
          slotIndex: slotBIdx,
          xPct: slotB.xPct,
          yPct: slotB.yPct,
          facing: slotB.xPct >= slotA.xPct ? 'left' : 'right',
          activity: 'huddle',
          partnerRoleId: roleId,
          bubble: lineB,
          bubbleUntil: nowMs + 5600,
          nextActionAt: nowMs + duration + 1200,
        };

        touched.add(roleId);
        touched.add(partnerId);
        continue;
      }
    }

    // 2) 去电脑工位外侧地板敲键盘查资料
    if (roll < 0.5) {
      const slotIndex = findFreeSlotIndex(next, 'desk', roleId);
      const slot = pickZoneSlot('desk', slotIndex);
      const bubble =
        Math.random() < 0.5 ? pickUniqueBubble(TYPING_BUBBLES, usedBubbles) : undefined;
      next[roleId] = {
        ...agent,
        zone: 'desk',
        slotIndex,
        xPct: slot.xPct,
        yPct: slot.yPct,
        facing: slot.facing,
        activity: 'typing',
        partnerRoleId: undefined,
        bubble,
        bubbleUntil: bubble ? nowMs + 3800 : undefined,
        nextActionAt: nowMs + randomBetween(9000, 15000),
      };
      touched.add(roleId);
      continue;
    }

    // 3) 去中央阳光人字地板围桌轻聊/安静思考（充分利用宽敞中央空间，不往角落扎堆）
    if (roll < 0.72) {
      const slotIndex = findFreeSlotIndex(next, 'table', roleId);
      const slot = pickZoneSlot('table', slotIndex);
      const bubble =
        Math.random() < 0.38 ? pickUniqueBubble(WHITEBOARD_BUBBLES, usedBubbles) : undefined;
      next[roleId] = {
        ...agent,
        zone: 'table',
        slotIndex,
        xPct: slot.xPct,
        yPct: slot.yPct,
        facing: slot.facing,
        activity: 'idle',
        partnerRoleId: undefined,
        bubble,
        bubbleUntil: bubble ? nowMs + 3600 : undefined,
        nextActionAt: nowMs + randomBetween(8500, 14500),
      };
      touched.add(roleId);
      continue;
    }

    // 4) 去咖啡吧或茶几左前开阔地板喝咖啡歇会儿
    if (roll < 0.86) {
      const slotIndex = findFreeSlotIndex(next, 'lounge', roleId);
      const slot = pickZoneSlot('lounge', slotIndex);
      const bubble =
        Math.random() < 0.55 ? pickUniqueBubble(COFFEE_BUBBLES, usedBubbles) : undefined;
      next[roleId] = {
        ...agent,
        zone: 'lounge',
        slotIndex,
        xPct: slot.xPct,
        yPct: slot.yPct,
        facing: slot.facing,
        activity: 'coffee',
        partnerRoleId: undefined,
        bubble,
        bubbleUntil: bubble ? nowMs + 3800 : undefined,
        nextActionAt: nowMs + randomBetween(8500, 14000),
      };
      touched.add(roleId);
      continue;
    }

    // 5) 走到大白板前理理方案脉络
    const wbIdx = findFreeSlotIndex(next, 'whiteboard', roleId);
    const wbSlot = pickZoneSlot('whiteboard', wbIdx);
    const wbBubble =
      Math.random() < 0.65 ? pickUniqueBubble(WHITEBOARD_BUBBLES, usedBubbles) : undefined;
    next[roleId] = {
      ...agent,
      zone: 'whiteboard',
      slotIndex: wbIdx,
      xPct: wbSlot.xPct,
      yPct: wbSlot.yPct,
      facing: wbSlot.facing,
      activity: 'whiteboard',
      partnerRoleId: undefined,
      bubble: wbBubble,
      bubbleUntil: wbBubble ? nowMs + 4000 : undefined,
      nextActionAt: nowMs + randomBetween(8000, 13000),
    };
    touched.add(roleId);
  }

  return next;
}

/**
 * 应用用户亲手拎起拖拽放下小人的结果：
 * - 锁定该分区动作 18 秒；
 * - 若落在另一位小伙伴身旁 (< 11% 距离)，立刻触发双人萌系打招呼冒泡！
 */
export function applyManualDropToZone(
  current: Record<string, LivingActorAgent>,
  roleId: string,
  zone: StudioZoneId,
  dropPoint: { xPct: number; yPct: number },
  nowMs = Date.now(),
): Record<string, LivingActorAgent> {
  const next: Record<string, LivingActorAgent> = { ...current };
  const prev = next[roleId];

  // 检测是否直接放到了另一位小伙伴身边（触发双人打招呼彩蛋）
  let nearestPartner: LivingActorAgent | null = null;
  let nearestDist = 11.5;
  for (const candidate of Object.values(next)) {
    if (candidate.roleId === roleId) continue;
    const dist = Math.hypot(
      candidate.xPct - dropPoint.xPct,
      candidate.yPct - dropPoint.yPct,
    );
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestPartner = candidate;
    }
  }

  const slotIndex = findFreeSlotIndex(next, zone, roleId);
  const slot = pickZoneSlot(zone, slotIndex);

  const activityByZone: Record<StudioZoneId, AutonomousActivity> = {
    desk: 'typing',
    table: nearestPartner ? 'huddle' : 'idle',
    whiteboard: 'whiteboard',
    lounge: 'coffee',
  };

  // 若放在伙伴身旁，优先落在该分区的安全空槽位上并面对面站好（严防自由偏移踩到茶几/椅子），触发双人打招呼冒泡
  if (nearestPartner) {
    const targetZone = nearestPartner.zone;
    const safeSlotIdx = findFreeSlotIndex(next, targetZone, roleId);
    const safeSlot = pickZoneSlot(targetZone, safeSlotIdx);
    const standLeft = safeSlot.xPct <= nearestPartner.xPct;

    next[roleId] = {
      roleId,
      zone: targetZone,
      slotIndex: safeSlotIdx,
      xPct: safeSlot.xPct,
      yPct: safeSlot.yPct,
      facing: standLeft ? 'right' : 'left',
      activity: 'huddle',
      partnerRoleId: nearestPartner.roleId,
      bubble: '👋 嗨！聊啥呢？',
      bubbleUntil: nowMs + 4200,
      manualLockUntil: nowMs + MANUAL_DROP_LOCK_MS,
      nextActionAt: nowMs + MANUAL_DROP_LOCK_MS + 3000,
    };

    next[nearestPartner.roleId] = {
      ...nearestPartner,
      facing: standLeft ? 'left' : 'right',
      activity: 'huddle',
      partnerRoleId: roleId,
      bubble: '😄 来得正好，一起看下！',
      bubbleUntil: nowMs + 4600,
      manualLockUntil: Math.max(
        nearestPartner.manualLockUntil ?? 0,
        nowMs + 8000,
      ),
    };

    return next;
  }

  const usedBubbles = collectActiveBubbles(next, nowMs, roleId);

  next[roleId] = {
    ...(prev ?? { roleId }),
    roleId,
    zone,
    slotIndex,
    xPct: slot.xPct,
    yPct: slot.yPct,
    facing: slot.facing,
    activity: activityByZone[zone],
    partnerRoleId: undefined,
    bubble: pickUniqueBubble(DROP_ZONE_REACTIONS[zone], usedBubbles),
    bubbleUntil: nowMs + 3600,
    manualLockUntil: nowMs + MANUAL_DROP_LOCK_MS,
    nextActionAt: nowMs + MANUAL_DROP_LOCK_MS + randomBetween(2000, 5000),
  };

  return next;
}
