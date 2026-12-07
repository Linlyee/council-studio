import type { CharacterAppearancePreset } from './CharacterCatalog';

export interface CharacterAvatarBadgeProps {
  appearance: CharacterAppearancePreset;
  size?: number;
  className?: string;
  ringColor?: string;
}

/**
 * 全站复用的软萌 Q 版 3D 手办半身大头贴 (v2 · 精准适配 512×512 透明底立绘)
 *
 * 采用温暖莫兰迪奶油棚拍径向底 + `origin-[50%_12%] scale-[1.95]` 精准聚焦软萌大脸与衣领配饰，
 * 确保发顶毛线帽/呆毛/丸子头完整不削、与 3D 工作室中的小人 100% 同一张脸。
 */
export function CharacterAvatarBadge({
  appearance,
  size = 36,
  className = '',
  ringColor,
}: CharacterAvatarBadgeProps) {
  const accent = ringColor || appearance.accentColor;

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 rounded-full overflow-hidden select-none ${className}`}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 38% 26%, #FFFDF9 0%, ${appearance.portraitBg} 68%, ${accent}22 100%)`,
        boxShadow: `inset 0 0 0 1.5px ${accent}3A, inset 0 1px 3px rgba(255, 255, 255, 0.9), 0 1px 3px rgba(68, 48, 30, 0.1)`,
      }}
      aria-label={appearance.label}
    >
      <img
        src={appearance.imageUrl}
        alt={appearance.label}
        draggable={false}
        decoding="async"
        className="w-full h-full object-cover object-[50%_6%] origin-[50%_12%] scale-[1.95] select-none pointer-events-none"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{
          boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.68)',
        }}
      />
    </span>
  );
}
