import type { CSSProperties } from 'react';
import type { CharacterAppearancePreset } from './CharacterCatalog';
import './office-animations.css';

export type CharacterPose =
  | 'idle'
  | 'walking'
  | 'thinking'
  | 'speaking'
  | 'presenting'
  | 'writing_board'
  | 'responding'
  | 'coordinating'
  | 'picked_up'
  | 'typing'
  | 'coffee';

/** 判断当前姿态是否会在角色头顶正上方留空区展示轻量状态微标（用于气泡自动留空避让） */
export function hasPoseTopBadge(pose: CharacterPose): boolean {
  return (
    pose === 'typing' ||
    pose === 'coffee' ||
    pose === 'thinking' ||
    pose === 'presenting' ||
    pose === 'writing_board' ||
    pose === 'coordinating'
  );
}

export type AmbientLightingMode = 'afternoon' | 'sunset' | 'night';

export interface OfficeCharacterFigureProps {
  appearance: CharacterAppearancePreset;
  pose: CharacterPose;
  facing?: 'left' | 'right';
  seated?: boolean;
  stanceColor?: string;
  selected?: boolean;
  /** 电影回放模式下作为“被回应/聚焦同伴”时点亮柔和暖琥珀环 */
  replayFocus?: boolean;
  /** 随舞台三时光照微调小人受光与地面 AO 阴影层次 */
  ambientLighting?: AmbientLightingMode;
  /** 当拖拽自定义任务卡悬停在该小人身上时，点亮冰蓝磁吸接收光环与轻提示 */
  dropTargetActive?: boolean;
  /** 松手落地瞬间触发一次 400ms Q 弹着陆挤压拉伸动效 */
  justDropped?: boolean;
  size?: number;
  className?: string;
}

/** 为不同预设生成错相呼吸相位，避免全员机械同步起伏 */
function getPhaseDelay(presetId: string): string {
  let sum = 0;
  for (let i = 0; i < presetId.length; i += 1) {
    sum += presetId.charCodeAt(i);
  }
  return `-${((sum % 7) * 0.48).toFixed(2)}s`;
}

/**
 * 3D 盲盒手办级职场小人舞台精灵 (Stage V3)
 *
 * 彻底告别扁平几何 SVG，渲染精抠高清透明 3D 职场小人 PNG，
 * 搭配脚底接触阴影（Contact Shadow）与 60fps Disney 弹性物理合成层动效：
 * - idle：自然呼吸起伏
 * - walking：Q 弹小碎步左右轻摆 + 挤压拉伸弹跳 + 朝向镜像翻转
 * - thinking：微歪头倾身沉思 + 悬浮思考微光点
 * - speaking：兴奋轻跃表达 + 脚底扩散对应 stanceColor 柔光声波环
 * - presenting / writing_board：优雅演示微摆 + 悬浮动态光笔微效
 * - responding：轻柔弹性点头响应
 * - coordinating：倾身呼应探讨 + 柔和协同星芒
 */
export function OfficeCharacterFigure({
  appearance,
  pose,
  facing = 'right',
  seated: _seated = false,
  stanceColor,
  selected = false,
  replayFocus = false,
  ambientLighting = 'afternoon',
  dropTargetActive = false,
  justDropped = false,
  size = 64,
  className = '',
}: OfficeCharacterFigureProps) {
  const activeColor = stanceColor || appearance.accentColor;
  const stageScale = appearance.stageScale ?? 1;
  const visualHeight = Math.round(size * stageScale);

  const containerWidth = Math.round(visualHeight * 0.56);
  const animStyle = {
    '--office-anim-delay': getPhaseDelay(appearance.id),
  } as CSSProperties;

  const isSpeaking = pose === 'speaking';
  const isPresenting = pose === 'presenting' || pose === 'writing_board';
  const isThinking = pose === 'thinking';
  const isCoordinating = pose === 'coordinating';
  const isPickedUp = pose === 'picked_up';
  const isTyping = pose === 'typing';
  const isCoffee = pose === 'coffee';
  const isNight = ambientLighting === 'night';
  const isSunset = ambientLighting === 'sunset';

  const spriteToneFilter = isPickedUp
    ? 'drop-shadow(0 15px 18px rgba(72, 46, 22, 0.30))'
    : dropTargetActive
      ? 'drop-shadow(0 5px 12px rgba(14, 165, 233, 0.44))'
      : selected
        ? 'drop-shadow(0 4px 8px rgba(37, 99, 235, 0.28))'
        : isNight
          ? 'brightness(0.94) contrast(1.04) saturate(1.04) drop-shadow(0 4px 6px rgba(24, 18, 12, 0.34))'
          : isSunset
            ? 'brightness(0.99) saturate(1.07) sepia(0.06) drop-shadow(0 3px 5px rgba(96, 54, 24, 0.22))'
            : 'drop-shadow(0 3px 4px rgba(78, 52, 28, 0.18))';

  return (
    <div
      className={`relative inline-flex items-end justify-center select-none pointer-events-none office-pose-${pose} ${className}`}
      style={{ width: containerWidth, height: visualHeight }}
    >
      {/* 1. 脚底选中冷钴蓝高亮光环 / 拖放任务冰蓝磁吸接收光环 */}
      {dropTargetActive ? (
        <>
          <span
            aria-hidden="true"
            className="office-drop-target-ring absolute left-1/2 rounded-full pointer-events-none"
            style={{
              bottom: Math.max(0, Math.round(size * 0.002)),
              width: Math.round(size * 0.72),
              height: Math.round(size * 0.22),
              border: '2px dashed #0EA5E9',
              backgroundColor: 'rgba(14, 165, 233, 0.18)',
              boxShadow: '0 0 18px rgba(14, 165, 233, 0.45)',
            }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -translate-x-1/2 px-2 py-[2px] rounded-full bg-sky-600/95 text-white text-[10px] font-semibold shadow-md whitespace-nowrap z-30"
            style={{
              bottom: 'calc(100% + 6px)',
            }}
          >
            松手派给TA执行
          </span>
        </>
      ) : selected ? (
        <span
          aria-hidden="true"
          className="absolute left-1/2 -translate-x-1/2 rounded-full pointer-events-none"
          style={{
            bottom: Math.max(0, Math.round(size * 0.005)),
            width: Math.round(size * 0.64),
            height: Math.round(size * 0.19),
            border: '2px solid #2563EB',
            backgroundColor: 'rgba(37, 99, 235, 0.14)',
            boxShadow: '0 0 12px rgba(37, 99, 235, 0.36)',
          }}
        />
      ) : replayFocus ? (
        <span
          aria-hidden="true"
          className="absolute left-1/2 -translate-x-1/2 rounded-full pointer-events-none"
          style={{
            bottom: Math.max(0, Math.round(size * 0.004)),
            width: Math.round(size * 0.62),
            height: Math.round(size * 0.18),
            border: `1.5px solid ${activeColor}`,
            backgroundColor: `${activeColor}1C`,
            boxShadow: `0 0 14px ${activeColor}44`,
          }}
        />
      ) : null}

      {/* 2. 发言时脚底扩散对应 stanceColor 的双层柔光声波环 */}
      {isSpeaking && (
        <>
          <span
            aria-hidden="true"
            className="office-voice-ring-1 absolute left-1/2 -translate-x-1/2 rounded-full pointer-events-none"
            style={{
              bottom: Math.round(size * 0.01),
              width: Math.round(size * 0.56),
              height: Math.round(size * 0.17),
              border: `2px solid ${activeColor}`,
              boxShadow: `0 0 8px ${activeColor}44`,
            }}
          />
          <span
            aria-hidden="true"
            className="office-voice-ring-2 absolute left-1/2 -translate-x-1/2 rounded-full pointer-events-none"
            style={{
              bottom: Math.round(size * 0.01),
              width: Math.round(size * 0.56),
              height: Math.round(size * 0.17),
              border: `1.5px solid ${activeColor}`,
            }}
          />
        </>
      )}

      {/* 3. 三层实体盲盒手办级投影：外层暖地板漫反射晕影 + 中层软 AO + 鞋底核心接触缝影 */}
      <span
        aria-hidden="true"
        className="office-contact-shadow absolute left-1/2 -translate-x-1/2 rounded-full pointer-events-none"
        style={{
          bottom: Math.round(size * 0.002),
          width: Math.round(size * 0.6),
          height: Math.round(size * 0.175),
          background: isNight
            ? 'radial-gradient(ellipse at center, rgba(32, 22, 16, 0.34) 0%, rgba(44, 30, 18, 0.14) 50%, rgba(44, 30, 18, 0) 78%)'
            : 'radial-gradient(ellipse at center, rgba(114, 76, 40, 0.18) 0%, rgba(132, 90, 48, 0.08) 52%, rgba(132, 90, 48, 0) 80%)',
        }}
      />
      <span
        aria-hidden="true"
        className="office-contact-shadow absolute left-1/2 -translate-x-1/2 rounded-full pointer-events-none"
        style={{
          bottom: Math.round(size * 0.012),
          width: Math.round(size * 0.44),
          height: Math.round(size * 0.125),
          background: isNight
            ? 'radial-gradient(ellipse at center, rgba(24, 16, 10, 0.44) 0%, rgba(36, 24, 14, 0.2) 52%, rgba(36, 24, 14, 0) 80%)'
            : 'radial-gradient(ellipse at center, rgba(72, 46, 22, 0.30) 0%, rgba(92, 60, 30, 0.13) 50%, rgba(92, 60, 30, 0) 78%)',
        }}
      />
      <span
        aria-hidden="true"
        className="office-contact-shadow absolute left-1/2 -translate-x-1/2 rounded-full pointer-events-none"
        style={{
          bottom: Math.round(size * 0.022),
          width: Math.round(size * 0.29),
          height: Math.round(size * 0.068),
          background: isNight
            ? 'radial-gradient(ellipse at center, rgba(16, 10, 6, 0.56) 0%, rgba(28, 18, 10, 0.18) 64%, rgba(28, 18, 10, 0) 88%)'
            : 'radial-gradient(ellipse at center, rgba(50, 31, 14, 0.38) 0%, rgba(72, 46, 22, 0.12) 64%, rgba(72, 46, 22, 0) 88%)',
        }}
      />

      {/* 4. 朝向镜像包裹层（保持自然统一 3D 手办比例，彻底消除坐/站缩尺跳闪） */}
      <div
        className={`relative w-full h-full flex items-end justify-center ${
          justDropped ? 'office-sprite-land-bounce' : ''
        }`}
        style={{
          transform: facing === 'left' ? 'scaleX(-1)' : undefined,
          transformOrigin: '50% 96%',
        }}
      >
        {/* 5. 60fps Disney 弹性物理动画包装层 */}
        <div
          className="office-sprite-anim relative w-full h-full flex items-end justify-center"
          style={animStyle}
        >
          <img
            src={appearance.imageUrl}
            alt={appearance.label}
            draggable={false}
            decoding="async"
            className="h-full w-auto max-w-none object-contain object-bottom select-none pointer-events-none"
            style={{
              transform: dropTargetActive ? 'scale(1.06)' : undefined,
              transition: 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1), filter 380ms ease',
              filter: spriteToneFilter,
            }}
          />
        </div>
      </div>

      {/* 5.5 + 6. 统一头顶留空区轻量活动状态微标（严格位于 bottom-[104%] 头顶之上，绝不遮挡眼睛、脸蛋与发型） */}
      {isTyping && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[104%] left-1/2 -translate-x-1/2 flex items-center gap-[3px] px-2 py-[3px] rounded-full bg-[#FFFDF9]/92 border border-amber-200/85 shadow-[0_2px_8px_rgba(78,52,28,0.12)]"
        >
          <span className="office-think-dot-1 w-[4px] h-[4px] rounded-full bg-amber-500" />
          <span className="office-think-dot-2 w-[4px] h-[4px] rounded-full bg-amber-400" />
          <span className="office-think-dot-3 w-[4px] h-[4px] rounded-full bg-sky-500" />
        </div>
      )}

      {isCoffee && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[104%] left-1/2 -translate-x-1/2 inline-flex items-center justify-center px-1.5 py-[1px] rounded-full bg-[#FFFDF9]/92 border border-amber-200/80 shadow-[0_2px_8px_rgba(78,52,28,0.12)] text-[11px] leading-tight"
        >
          ☕
        </span>
      )}

      {isThinking && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[104%] left-1/2 -translate-x-1/2 inline-flex items-center gap-1 px-2 py-[3px] rounded-full bg-[#FFFDF9]/92 border border-[#3A3028]/10 shadow-[0_2px_8px_rgba(78,52,28,0.12)]"
        >
          <span
            className="office-think-dot-1 w-[4px] h-[4px] rounded-full"
            style={{ backgroundColor: activeColor }}
          />
          <span
            className="office-think-dot-2 w-[5px] h-[5px] rounded-full"
            style={{ backgroundColor: activeColor }}
          />
          <span
            className="office-think-dot-3 w-[6px] h-[6px] rounded-full bg-white"
            style={{ border: `1.5px solid ${activeColor}` }}
          />
        </div>
      )}

      {isPresenting && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[104%] left-1/2 -translate-x-1/2 inline-flex items-center justify-center w-[22px] h-[22px] rounded-full bg-[#FFFDF9]/92 border border-[#3A3028]/10 shadow-[0_2px_8px_rgba(78,52,28,0.12)]"
        >
          <svg viewBox="0 0 24 24" className="office-present-pen w-3.5 h-3.5 overflow-visible">
            <path
              d="M3 18 Q9 12 15 15 T21 7"
              fill="none"
              stroke={activeColor}
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeDasharray="3 2.5"
              opacity="0.78"
            />
            <g transform="translate(15, 8) rotate(36)">
              <rect x="-2" y="-6.5" width="4" height="11" rx="1.6" fill="#FFFFFF" stroke={activeColor} strokeWidth="1.3" />
              <rect x="-2" y="-6.5" width="4" height="3.2" rx="1" fill={activeColor} />
              <polygon points="-1.4,4.5 1.4,4.5 0,7.5" fill={activeColor} />
            </g>
          </svg>
        </div>
      )}

      {isCoordinating && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[104%] left-1/2 -translate-x-1/2 inline-flex items-center justify-center w-[20px] h-[20px] rounded-full bg-[#FFFDF9]/92 border border-[#3A3028]/10 shadow-[0_2px_8px_rgba(78,52,28,0.12)]"
        >
          <svg viewBox="0 0 20 20" className="office-coord-spark w-3.5 h-3.5">
            <path
              d="M10 1.5 L12 7.2 L18 9.2 L12 11.2 L10 17 L8 11.2 L2 9.2 L8 7.2 Z"
              fill={activeColor}
              stroke="#FFFFFF"
              strokeWidth="0.9"
            />
          </svg>
        </div>
      )}
    </div>
  );
}
