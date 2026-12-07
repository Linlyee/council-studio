/**
 * Warm 3D Living Studio · 新一代软萌 Q 版手办外貌预设目录与角色稳定解析器 (v2)
 *
 * - 彻底零混用旧商务风，全站 100% 采用统一 512×512 软萌盲盒手办画风（含 ?v=2 防缓存）；
 * - CHARACTER_PRESETS 精简展示 7 款完全不重复的全新软萌形象供新建/编辑角色挑选；
 * - 完整保留 `director_emerald` 历史枚举与兼容解析，老数据 100% 不破图。
 */

export type CharacterAppearanceId =
  | 'partner_lin'
  | 'partner_su'
  | 'partner_chen'
  | 'partner_lu'
  | 'exec_slate'
  | 'designer_coral'
  | 'analyst_indigo'
  | 'director_emerald';

export type CharacterHairStyle =
  | 'short_wave'
  | 'shoulder_bob'
  | 'side_part'
  | 'spiky_modern'
  | 'bun_sleek'
  | 'curly_short'
  | 'slick_back'
  | 'ponytail';

export type CharacterOutfitStyle = 'blazer' | 'cardigan' | 'vest' | 'jacket';

export type CharacterAccessory =
  | 'glasses'
  | 'hairpin'
  | 'headphones'
  | 'badge'
  | 'none';

export interface CharacterAppearancePreset {
  id: CharacterAppearanceId;
  label: string;
  styleHint: string;
  /** 高清透明底 512×512 软萌 Q 版小人 PNG 路径（带 ?v=2 缓存破坏） */
  imageUrl: string;
  /** 温润莫兰迪奶油肖像底色 */
  portraitBg: string;
  /** 3D 舞台身高微调系数（新一代全员统一 2 头身比例，默认为 1） */
  stageScale?: number;
  skinTone: string;
  hairColor: string;
  hairStyle: CharacterHairStyle;
  outfitPrimary: string;
  outfitSecondary: string;
  outfitStyle: CharacterOutfitStyle;
  accessory: CharacterAccessory;
  accentColor: string;
}

/** 7 款完全不重复的全新软萌 Q 版盲盒形象（供团队与新建角色选择器展示） */
export const CHARACTER_PRESETS: CharacterAppearancePreset[] = [
  {
    id: 'partner_lin',
    label: '焦糖针织战略官',
    styleHint: '蓬松卷发 · 焦糖针织开衫 · 金丝圆镜',
    imageUrl: '/characters/partner_lin.png?v=2',
    portraitBg: '#F4EAE0',
    stageScale: 1,
    skinTone: '#F7D7C2',
    hairColor: '#4A3931',
    hairStyle: 'short_wave',
    outfitPrimary: '#B8895C',
    outfitSecondary: '#FAF6F0',
    outfitStyle: 'cardigan',
    accessory: 'glasses',
    accentColor: '#D97706',
  },
  {
    id: 'partner_su',
    label: '抹茶围巾洞察家',
    styleHint: '高丸子头 · 抹茶针织围巾 · 卡其背带裤',
    imageUrl: '/characters/partner_su.png?v=2',
    portraitBg: '#E6F1E9',
    stageScale: 1,
    skinTone: '#FDE1CF',
    hairColor: '#363230',
    hairStyle: 'bun_sleek',
    outfitPrimary: '#4F7759',
    outfitSecondary: '#FAF6F0',
    outfitStyle: 'cardigan',
    accessory: 'none',
    accentColor: '#059669',
  },
  {
    id: 'partner_chen',
    label: '雾蓝卫衣架构师',
    styleHint: '清爽黑短发 · 雾霾蓝卫衣 · 挂脖耳机',
    imageUrl: '/characters/partner_chen.png?v=2',
    portraitBg: '#E6EEF6',
    stageScale: 1,
    skinTone: '#F3D1BB',
    hairColor: '#22252A',
    hairStyle: 'side_part',
    outfitPrimary: '#6E85A3',
    outfitSecondary: '#F1F5F9',
    outfitStyle: 'jacket',
    accessory: 'headphones',
    accentColor: '#2563EB',
  },
  {
    id: 'partner_lu',
    label: '姜黄呆毛挑战者',
    styleHint: '翘起呆毛 · 姜黄灯芯绒 · 玳瑁半框镜',
    imageUrl: '/characters/partner_lu.png?v=2',
    portraitBg: '#F6EBDC',
    stageScale: 1,
    skinTone: '#EFC9AE',
    hairColor: '#6D432E',
    hairStyle: 'spiky_modern',
    outfitPrimary: '#C6852E',
    outfitSecondary: '#FEF3C7',
    outfitStyle: 'jacket',
    accessory: 'glasses',
    accentColor: '#EA580C',
  },
  {
    id: 'analyst_indigo',
    label: '毛线帽小侦探',
    styleHint: '深蓝毛线帽 · 针织马甲 · 手持放大镜',
    imageUrl: '/characters/analyst_indigo.png?v=2',
    portraitBg: '#E8ECF7',
    stageScale: 1,
    skinTone: '#F6D7C4',
    hairColor: '#563D30',
    hairStyle: 'curly_short',
    outfitPrimary: '#4E5D8A',
    outfitSecondary: '#EFF6FF',
    outfitStyle: 'vest',
    accessory: 'glasses',
    accentColor: '#4F46E5',
  },
  {
    id: 'exec_slate',
    label: '燕麦风衣统筹官',
    styleHint: '暖棕分头 · 燕麦羊毛风衣 · 沉稳思考',
    imageUrl: '/characters/exec_slate.png?v=2',
    portraitBg: '#F2ECE4',
    stageScale: 1,
    skinTone: '#F9DEC9',
    hairColor: '#7A6252',
    hairStyle: 'slick_back',
    outfitPrimary: '#C7B6A2',
    outfitSecondary: '#F5F0EB',
    outfitStyle: 'blazer',
    accessory: 'none',
    accentColor: '#64748B',
  },
  {
    id: 'designer_coral',
    label: '蜜桃双马尾画家',
    styleHint: '活力双马尾 · 蜜桃珊瑚卫衣 · 彩色发夹',
    imageUrl: '/characters/designer_coral.png?v=2',
    portraitBg: '#FAEAE4',
    stageScale: 1,
    skinTone: '#FADBC7',
    hairColor: '#C57B48',
    hairStyle: 'ponytail',
    outfitPrimary: '#E58268',
    outfitSecondary: '#FFF7ED',
    outfitStyle: 'cardigan',
    accessory: 'hairpin',
    accentColor: '#E11D48',
  },
];

/** 兼容历史 `director_emerald` ID（复用蜜桃双马尾全新软萌精抠图，零破图） */
const LEGACY_DIRECTOR_EMERALD_PRESET: CharacterAppearancePreset = {
  ...CHARACTER_PRESETS[6],
  id: 'director_emerald',
  imageUrl: '/characters/director_emerald.png?v=2',
};

const PRESET_MAP = new Map<string, CharacterAppearancePreset>([
  ...CHARACTER_PRESETS.map((preset): [string, CharacterAppearancePreset] => [preset.id, preset]),
  ['director_emerald', LEGACY_DIRECTOR_EMERALD_PRESET],
]);

/** 内置角色专属锁定映射（4 位主力合伙人 + 4 位经典预设全员零旧图） */
const BUILTIN_ROLE_MAP: Record<string, CharacterAppearanceId> = {
  role_partner_growth: 'partner_lin',
  role_partner_insight: 'partner_su',
  role_partner_logic: 'partner_chen',
  role_partner_challenger: 'partner_lu',
  role_preset_moderator: 'exec_slate',
  role_preset_specialist: 'analyst_indigo',
  role_preset_critic: 'partner_lu',
  role_preset_synthesizer: 'designer_coral',
};

const ROLE_TYPE_FALLBACK: Record<string, CharacterAppearanceId> = {
  moderator: 'exec_slate',
  specialist: 'analyst_indigo',
  critic: 'partner_lu',
  synthesizer: 'designer_coral',
};

function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * 解析角色的软萌 3D 手办外貌预设
 * 优先级：
 * 1. roleAvatar 直接命中预设 ID（含向后兼容 `director_emerald`）；
 * 2. 内置角色专属锁定映射；
 * 3. 其他自定义角色按 roleId 确定性哈希稳定映射到 7 款新形象（空 roleId 时按 roleType 兜底）。
 */
export function resolveCharacterAppearance(
  roleId: string,
  roleAvatar?: string | null,
  roleType?: string,
): CharacterAppearancePreset {
  const normalizedAvatar = roleAvatar?.trim();
  if (normalizedAvatar) {
    const exact = PRESET_MAP.get(normalizedAvatar);
    if (exact) return exact;
  }

  const normalizedRoleId = (roleId || '').trim();
  if (normalizedRoleId && normalizedRoleId in BUILTIN_ROLE_MAP) {
    const builtinId = BUILTIN_ROLE_MAP[normalizedRoleId];
    const preset = PRESET_MAP.get(builtinId);
    if (preset) return preset;
  }

  if (normalizedRoleId) {
    const index = hashString(normalizedRoleId) % CHARACTER_PRESETS.length;
    return CHARACTER_PRESETS[index];
  }

  if (roleType && roleType in ROLE_TYPE_FALLBACK) {
    const fallbackId = ROLE_TYPE_FALLBACK[roleType];
    const preset = PRESET_MAP.get(fallbackId);
    if (preset) return preset;
  }

  return CHARACTER_PRESETS[0];
}
