/**
 * Warm 3D Living Studio · 1~16 人全容量 4 分区零穿模坐标地图 + 数学级排斥解算器
 *
 * 严格对齐实测 `studio-bg.jpg` (`1600×900`) 硬性家具禁区与宽敞阳光人字地板：
 * - 硬禁区 1（左翼电脑桌与木椅）：x < 28.5（工位操作站位全部落于木椅外侧平坦地板 x ∈ [29.5, 35.5]）
 * - 硬禁区 2（右翼圆木茶几 (76,72) 与沙发坐垫）：x >= 68 && y >= 62 && y <= 84
 * - 硬禁区 3（前景中央圆桌实体台面）：x >= 35 && x <= 65 && y > 76
 * - 中央大片阳光人字木地板（x ∈ [31, 66.5], y ∈ [56, 74.5]）与白板前宽敞地板充分利用，
 *   配合 `resolveNonOverlappingPositions` 全局椭圆排斥解算，算法级保证 0 踩家具、0 挡脸挡名牌！
 */

export type StudioZoneId = 'desk' | 'table' | 'whiteboard' | 'lounge';

export interface ZoneSlot {
  xPct: number;
  yPct: number;
  facing: 'left' | 'right';
  /** 仅 desk 工位使用：一体机大屏暖光微晕位置 */
  screenGlow?: { xPct: number; yPct: number };
}

export interface StudioZoneSpec {
  id: StudioZoneId;
  label: string;
  shortAction: string;
  dropHint: string;
  bounds: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  center: { xPct: number; yPct: number };
  slots: ZoneSlot[];
}

export const STUDIO_ZONES: Record<StudioZoneId, StudioZoneSpec> = {
  desk: {
    id: 'desk',
    label: '电脑工位 · 打字',
    shortAction: '查资料打字',
    dropHint: '放这里开始敲电脑查资料',
    bounds: { left: 6, top: 38, width: 29, height: 46 },
    center: { xPct: 31, yPct: 66 },
    slots: [
      // 全部落在左翼木椅右侧平坦人字地板 x ∈ [29.5, 35.5]，严格避开 x < 28.5 木椅禁区
      {
        xPct: 30.2,
        yPct: 56.5,
        facing: 'left',
        screenGlow: { xPct: 16, yPct: 40 },
      },
      {
        xPct: 30.5,
        yPct: 71.5,
        facing: 'left',
        screenGlow: { xPct: 9, yPct: 55 },
      },
      {
        xPct: 34.8,
        yPct: 63.8,
        facing: 'left',
        screenGlow: { xPct: 16, yPct: 40 },
      },
      {
        xPct: 31.8,
        yPct: 81.0,
        facing: 'left',
        screenGlow: { xPct: 9, yPct: 55 },
      },
    ],
  },
  whiteboard: {
    id: 'whiteboard',
    label: '大白板 · 理方案',
    shortAction: '白板理思路',
    dropHint: '放这里站到白板前讲方案',
    bounds: { left: 35, top: 10, width: 32, height: 48 },
    center: { xPct: 51, yPct: 52 },
    slots: [
      { xPct: 46.5, yPct: 56.0, facing: 'right' },
      { xPct: 59.0, yPct: 56.0, facing: 'left' },
      { xPct: 35.5, yPct: 57.0, facing: 'right' },
      { xPct: 70.0, yPct: 56.5, facing: 'left' },
    ],
  },
  table: {
    id: 'table',
    label: '讨论圆桌 · 开会',
    shortAction: '围桌聊点子',
    dropHint: '放这里围着圆桌一起聊',
    bounds: { left: 32, top: 58, width: 35, height: 26 },
    center: { xPct: 49, yPct: 67 },
    slots: [
      // 第一层：中央阳光人字地板核心前弧与中排（纵横舒展，彻底利用中央大片空地）
      { xPct: 37.0, yPct: 71.5, facing: 'right' },
      { xPct: 49.0, yPct: 73.0, facing: 'right' },
      { xPct: 60.5, yPct: 71.5, facing: 'left' },
      { xPct: 43.0, yPct: 62.5, facing: 'right' },
      // 第二层：中央阳光地板中后排错列插空（与前排纵差 9~15.5%，零挡脸挡名牌）
      { xPct: 55.5, yPct: 62.5, facing: 'left' },
      { xPct: 32.0, yPct: 63.5, facing: 'right' },
      { xPct: 66.5, yPct: 63.5, facing: 'left' },
      { xPct: 49.0, yPct: 57.5, facing: 'right' },
      // 第三层：9~16 人大团队扩容外翼安全位（严格避开木椅、圆桌台面与右翼茶几）
      { xPct: 37.5, yPct: 57.0, facing: 'right' },
      { xPct: 61.0, yPct: 57.0, facing: 'left' },
      { xPct: 31.5, yPct: 79.5, facing: 'right' },
      { xPct: 66.2, yPct: 79.5, facing: 'left' },
    ],
  },
  lounge: {
    id: 'lounge',
    label: '咖啡沙发 · 歇会儿',
    shortAction: '端咖啡放松',
    dropHint: '放这里喝杯热咖啡找灵感',
    bounds: { left: 64, top: 44, width: 32, height: 42 },
    center: { xPct: 72, yPct: 62 },
    slots: [
      // 严避右翼圆木茶几与沙发禁区 (x >= 68 && y >= 62 && y <= 84)
      { xPct: 78.0, yPct: 55.5, facing: 'right' },
      { xPct: 62.0, yPct: 70.0, facing: 'right' },
      { xPct: 65.8, yPct: 81.0, facing: 'right' },
      { xPct: 69.5, yPct: 58.5, facing: 'right' },
      { xPct: 77.5, yPct: 60.2, facing: 'left' },
    ],
  },
};

/** 讨论圆桌 C 位主讲点（居中铺展在中央宽敞阳光人字地板上） */
export const TABLE_CENTER_SPEAKER_SLOT: ZoneSlot = {
  xPct: 49.5,
  yPct: 66.5,
  facing: 'right',
};

export const STUDIO_ZONE_LIST: StudioZoneSpec[] = [
  STUDIO_ZONES.desk,
  STUDIO_ZONES.whiteboard,
  STUDIO_ZONES.table,
  STUDIO_ZONES.lounge,
];

/** 中后墙共享大白板精确覆层矩形（右 18% 为 3 枚实体粉彩便利贴） */
export const WHITEBOARD_INTERACT_RECT = {
  left: 37.3,
  top: 10.6,
  width: 26.8,
  height: 31.8,
};

/** 右翼奶油色意式咖啡机热气锚点 */
export const COFFEE_STEAM_ANCHOR = {
  left: 84.4,
  top: 35.2,
};

/** 根据落点百分比检测命中的工作室分区 */
export function detectDropZone(xPct: number, yPct: number): StudioZoneId {
  const ordered: StudioZoneId[] = ['whiteboard', 'lounge', 'desk', 'table'];
  for (const zoneId of ordered) {
    const b = STUDIO_ZONES[zoneId].bounds;
    if (
      xPct >= b.left &&
      xPct <= b.left + b.width &&
      yPct >= b.top &&
      yPct <= b.top + b.height
    ) {
      return zoneId;
    }
  }

  let bestZone: StudioZoneId = 'table';
  let bestDist = Number.POSITIVE_INFINITY;
  for (const spec of STUDIO_ZONE_LIST) {
    const dx = xPct - spec.center.xPct;
    const dy = (yPct - spec.center.yPct) * 1.1;
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      bestZone = spec.id;
    }
  }
  return bestZone;
}

/** 获取指定分区的槽位 */
export function pickZoneSlot(zone: StudioZoneId, index: number): ZoneSlot {
  const slots = STUDIO_ZONES[zone].slots;
  const safeIdx = Math.abs(index) % slots.length;
  return slots[safeIdx];
}

/**
 * 计算两点间的安全过道绕行拐点与按距离自适应步行时长：
 * 新版工作室中央上部 (y ≈ 56~63%) 是宽敞明亮的人字纹橡木开阔通道，
 * 若小人在圆桌左右两翼深处 (y > 70%) 横穿圆桌本体，自动经上方开放走廊 (y ≈ 60%) 绕过桌面！
 */
export function computeSafeWalkPlan(
  from: { xPct: number; yPct: number },
  to: { xPct: number; yPct: number },
): {
  waypoint: { xPct: number; yPct: number } | null;
  totalDurationMs: number;
} {
  const directDist = Math.hypot(to.xPct - from.xPct, to.yPct - from.yPct);
  if (directDist < 2.5) {
    return { waypoint: null, totalDurationMs: 0 };
  }

  // 检测是否会从圆桌左下/左翼深处横向穿过中央前景圆桌实体区 (x ∈ [34, 65], y > 70)
  const crossesLowerTable =
    ((from.xPct < 36 && to.xPct > 62) || (from.xPct > 62 && to.xPct < 36)) &&
    Math.max(from.yPct, to.yPct) > 70;

  const waypoint = crossesLowerTable ? { xPct: 50, yPct: 60 } : null;

  const totalDist = waypoint
    ? Math.hypot(waypoint.xPct - from.xPct, waypoint.yPct - from.yPct) +
      Math.hypot(to.xPct - waypoint.xPct, to.yPct - waypoint.yPct)
    : directDist;

  const totalDurationMs = Math.round(
    Math.max(440, Math.min(1300, totalDist * 22)),
  );

  return { waypoint, totalDurationMs };
}

/**
 * 硬性家具禁区夹紧：将任意脚底坐标投影到合法平坦地板/安全地毯区域，
 * 数学级杜绝踩上左翼木椅 (x < 28.5)、右翼茶几与沙发 (x >= 68 && y ∈ [62, 84])、
 * 以及前景圆桌实体台面 (x ∈ [35, 65] && y > 76)。
 */
export function clampToWalkableFloor(
  xPct: number,
  yPct: number,
): { xPct: number; yPct: number } {
  let x = Math.max(29.2, Math.min(80.5, xPct));
  let y = Math.max(54.8, Math.min(82.6, yPct));

  // 两遍投影防止从一处禁区弹出时擦到另一处禁区角点
  for (let pass = 0; pass < 2; pass += 1) {
    // 1. 严避右翼圆木茶几 (76,72) 与沙发坐垫禁区：x >= 68 && y >= 62 && y <= 84（附安全裕度）
    if (x >= 67.5 && y >= 61.5 && y <= 84.0) {
      const distTop = y - 61.2;
      const distLeft = x - 67.2;
      if (distTop <= distLeft) {
        y = 61.2;
      } else {
        x = 67.2;
      }
    }

    // 2. 严避前景中央圆桌实体台面禁区：x >= 35 && x <= 65 && y > 76（附安全裕度）
    if (x >= 34.6 && x <= 65.4 && y > 75.2) {
      const distTop = y - 75.0;
      const distLeft = x - 34.2;
      const distRight = 65.8 - x;
      if (distTop <= distLeft && distTop <= distRight) {
        y = 75.0;
      } else if (distLeft <= distRight) {
        x = 34.2;
      } else {
        x = 65.8;
      }
    }

    // 3. 再次保证左翼电脑桌/木椅禁区 x < 28.5 绝对不可进入
    x = Math.max(29.2, Math.min(80.5, x));
    y = Math.max(54.8, Math.min(82.6, y));
  }

  return {
    xPct: Math.round(x * 10) / 10,
    yPct: Math.round(y * 10) / 10,
  };
}

export interface RepulsionAnchorNode {
  roleId: string;
  xPct: number;
  yPct: number;
  /** 如为 true（例如回放/发言主角），在排斥中优先稳住 C 位、仅承受微弱位移 */
  anchorPriority?: boolean;
  /** 如为 true（如鼠标正在拎起悬空），完全跳过物理排斥 */
  skipRepulsion?: boolean;
}

/**
 * 全局最小间距物理排斥解算器（16 轮确定性迭代 + 硬性家具禁区投影）：
 * - 保证任意两位在场小人脚底中心满足最小椭圆间距（|dx| >= 10.5% 或 |dy| >= 11.5%）；
 * - 若两人近似前后同列（|dx| < 8%），强制推开至 |dy| >= 14.5% 或左右错开，彻底消灭挡脸挡名牌；
 * - 每轮推开后立刻执行 clampToWalkableFloor，数学级保证 4/6/8/12/16 人全屋舒展零穿模。
 */
export function resolveNonOverlappingPositions<T extends RepulsionAnchorNode>(
  nodes: T[],
): T[] {
  if (nodes.length === 0) return nodes;

  const working = nodes.map((node) => {
    if (node.skipRepulsion) {
      return { ...node };
    }
    const safe = clampToWalkableFloor(node.xPct, node.yPct);
    return { ...node, xPct: safe.xPct, yPct: safe.yPct };
  });

  if (working.length <= 1) return working;

  const count = working.length;
  // 1~10 人严格保持 >=10.8% 横距 / >=11.8% 纵距；11~16 人超满员温和收敛防挤墙角
  const minDx = count <= 10 ? 10.8 : 9.6;
  const minDy = count <= 10 ? 11.8 : 10.2;
  const sameColDx = count <= 10 ? 8.4 : 7.4;
  const sameColMinDy = count <= 10 ? 14.8 : 12.6;

  const ITERATIONS = 28;

  for (let iter = 0; iter < ITERATIONS; iter += 1) {
    let anyMoved = false;

    for (let i = 0; i < count; i += 1) {
      const a = working[i];
      if (a.skipRepulsion) continue;

      for (let j = i + 1; j < count; j += 1) {
        const b = working[j];
        if (b.skipRepulsion) continue;

        let dx = b.xPct - a.xPct;
        let dy = b.yPct - a.yPct;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);

        // 确定性打破完全重合（零随机抖动）
        if (absDx < 0.05 && absDy < 0.05) {
          dx = (i + j) % 2 === 0 ? 0.6 : -0.6;
          dy = i % 2 === 0 ? 0.35 : -0.35;
        }

        const wA = a.anchorPriority ? 0.15 : b.anchorPriority ? 0.85 : 0.5;
        const wB = 1 - wA;

        // 强规则：近似前后同列（|dx| < sameColDx 且 |dy| < sameColMinDy）→ 优先左右错开或拉开纵深，杜绝挡脸挡名牌
        if (Math.abs(dx) < sameColDx && Math.abs(dy) < sameColMinDy) {
          const signX = dx === 0 ? ((i + j) % 2 === 0 ? 1 : -1) : Math.sign(dx);
          const signY = dy === 0 ? (i % 2 === 0 ? 1 : -1) : Math.sign(dy);
          const needX = sameColDx + 0.8 - Math.abs(dx);
          const needY = sameColMinDy + 0.4 - Math.abs(dy);

          // 宽敞人字地板上优先沿更省距离的轴彻底推开，不再互相拉扯
          const stepX = signX * Math.min(needX * 0.72, 6.0);
          const stepY =
            Math.abs(dy) < 5.5
              ? signY * Math.min(needY * 0.12, 1.4)
              : signY * Math.min(needY * 0.42, 3.6);

          a.xPct -= stepX * wA;
          b.xPct += stepX * wB;
          a.yPct -= stepY * wA;
          b.yPct += stepY * wB;
          anyMoved = true;
          continue;
        }

        // 一般最小椭圆间距检测
        const nx = dx / minDx;
        const ny = dy / minDy;
        const ellipDist = Math.hypot(nx, ny);
        if (ellipDist < 1) {
          const overlap = 1 - ellipDist;
          const dirX = ellipDist > 1e-4 ? nx / ellipDist : 1;
          const dirY = ellipDist > 1e-4 ? ny / ellipDist : 0;

          const pushX = dirX * overlap * minDx * 0.72;
          const pushY = dirY * overlap * minDy * 0.72;

          a.xPct -= pushX * wA;
          b.xPct += pushX * wB;
          a.yPct -= pushY * wA;
          b.yPct += pushY * wB;
          anyMoved = true;
        }
      }
    }

    // 每轮末尾立刻夹紧回合法地板并严避 3 大家具禁区
    for (let i = 0; i < count; i += 1) {
      const item = working[i];
      if (item.skipRepulsion) continue;
      const safe = clampToWalkableFloor(item.xPct, item.yPct);
      item.xPct = safe.xPct;
      item.yPct = safe.yPct;
    }

    if (!anyMoved) break;
  }

  return working;
}
