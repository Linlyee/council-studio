import './office-animations.css';

export interface OfficeSceneBackdropProps {
  seatCount: number;
  seatCoords: Array<{ x: number; y: number; side: 'left' | 'right' | 'bottom' | 'top' }>;
  whiteboardVersion: number;
  whiteboardHeadline: string;
  whiteboardStickyColors: string[];
  isWhiteboardActive: boolean;
  isHuddleActive: boolean;
  activeActorSeatIndices?: number[];
  onWhiteboardClick?: () => void;
  /** 全屏沉浸沙盘模式下增强白板清晰度与通透晨光层次 */
  sandboxMode?: boolean;
  /** 点击东侧咖啡茶几发起互动/深聊回调 */
  onCoffeeCornerClick?: () => void;
  /** 点击后方黑皮董事长主位椅触发发言回调 */
  onChairClick?: () => void;
}

/** 优雅裁剪白板摘要，确保在左中空白区舒适呈现、绝不覆盖右侧彩色便利贴 */
function clipBoardHeadline(text: string, maxChars = 28): string {
  const clean = (text || '').trim();
  if (!clean) return '围桌探讨中，等待首次共识落板…';
  return clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean;
}

/**
 * 3D 阳光微缩建筑工作室无人实景背景与自然融合交互层 (Stage V5)
 *
 * - 底层：16:9 高定 3D 阳光微缩建筑工作室实景图（`/office/studio-bg.jpg`）；
 * - 全面去“网页塑料贴片感”：
 *   1. 北墙玻璃白板改为半透明磨砂炭墨手写感排印 + 右上极轻 `vN` 水印标，自然融入 3D 玻璃板；
 *   2. 取消黑皮老板椅上方常驻黑胶囊贴纸，改为隐形交互热区（left: 33%, top: 52%），仅悬停温柔浮现提示，点击触发 onChairClick；
 *   3. 保留意式咖啡机 3 缕细腻上升热气、咖啡茶几悬停热区与东侧圆地毯协作高光。
 */
export function OfficeSceneBackdrop({
  whiteboardVersion,
  whiteboardHeadline,
  isWhiteboardActive,
  isHuddleActive,
  onWhiteboardClick,
  sandboxMode = false,
  onCoffeeCornerClick,
  onChairClick,
}: OfficeSceneBackdropProps) {
  const headlineText = clipBoardHeadline(whiteboardHeadline, sandboxMode ? 42 : 28);

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none"
      role="img"
      aria-label="3D 阳光微缩建筑设计工作室实景"
    >
      {/* 1. 高定 3D 阳光工作室无人实景底图 */}
      <img
        src="/office/studio-bg.jpg?v=2"
        alt="3D 阳光微缩建筑设计工作室"
        draggable={false}
        decoding="async"
        className="w-full h-full object-cover select-none pointer-events-none block"
      />

      {/* 全屏沙盘通透晨光氛围轻晕（极其克制，增强立体景深） */}
      {sandboxMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 68% 54% at 48% 26%, rgba(255, 253, 245, 0.14) 0%, rgba(255, 255, 255, 0) 70%)',
          }}
        />
      )}

      {/* 2. 北墙玻璃大白板交互区（自然磨砂炭墨排印，彻底去网页药丸/进度条塑料感） */}
      <button
        type="button"
        onClick={onWhiteboardClick}
        disabled={!onWhiteboardClick}
        title="点击查看中央战略白板方案演进明细"
        style={{
          left: '37.8%',
          top: '22.8%',
          width: '24.4%',
          height: '24.4%',
        }}
        className={`group absolute rounded-[6px] text-left transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 ${
          onWhiteboardClick ? 'cursor-pointer' : 'cursor-default'
        } ${
          isWhiteboardActive
            ? 'ring-1 ring-sky-400/60 shadow-[0_0_20px_rgba(56,189,248,0.2)]'
            : 'hover:bg-white/[0.08]'
        }`}
      >
        {/* 活跃写入时极克制的玻璃边沿柔光 */}
        {isWhiteboardActive && (
          <span
            aria-hidden="true"
            className="office-wb-active-glow pointer-events-none absolute -inset-[1px] rounded-[7px] border border-sky-400/75"
          />
        )}

        {/* 白板左中空白内容区（避开右侧原图自带彩色便利贴，半透明炭墨融入玻璃反光） */}
        <div
          className="pointer-events-none absolute flex flex-col justify-center gap-1 overflow-hidden px-1.5"
          style={{
            left: '5%',
            top: '10%',
            width: '63%',
            height: '80%',
          }}
        >
          <div className="flex items-center justify-between gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isWhiteboardActive
                    ? 'bg-sky-500/90 animate-pulse'
                    : whiteboardVersion > 0
                      ? 'bg-emerald-600/75'
                      : 'bg-slate-400/65'
                }`}
              />
              <span className="text-[8.5px] font-medium tracking-wide uppercase text-slate-500/70 truncate">
                Board
              </span>
            </span>
            <span className="font-mono text-[9px] font-semibold text-slate-500/75 shrink-0 tabular-nums">
              v{whiteboardVersion}
            </span>
          </div>

          <p
            className={`leading-[1.36] font-medium text-slate-700/82 line-clamp-2 ${
              sandboxMode ? 'text-[10.5px]' : 'text-[9px]'
            }`}
            style={{
              textShadow: '0 1px 0 rgba(255, 255, 255, 0.55)',
            }}
          >
            {headlineText}
          </p>

          {/* 极轻手绘感炭笔微划线（融合玻璃白板底色） */}
          <span
            aria-hidden="true"
            className={`mt-0.5 block h-[1px] w-[72%] rounded-full transition-colors ${
              isWhiteboardActive ? 'bg-sky-500/45' : 'bg-slate-500/22'
            }`}
          />
        </div>
      </button>

      {/* 3. 后方黑皮董事长主位隐形交互热区（平时干净零贴纸，仅悬停温柔浮现提示） */}
      <button
        type="button"
        onClick={onChairClick}
        disabled={!onChairClick}
        aria-label="董事长主位，点击发言"
        style={{
          left: '33%',
          top: '52%',
          width: '9.5%',
          height: '13%',
        }}
        className={`group absolute -translate-x-1/2 -translate-y-1/2 rounded-xl flex items-start justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
          onChairClick ? 'cursor-pointer' : 'cursor-default pointer-events-none'
        }`}
      >
        <span className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 transition-all duration-180 -mt-5 px-2.5 py-[3px] rounded-full bg-[#2B241E]/82 backdrop-blur-[6px] border border-amber-200/35 text-[10px] font-medium tracking-wide text-amber-50/95 shadow-sm whitespace-nowrap flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-300/90 shrink-0" />
          <span>董事长主位 · 点击发言</span>
        </span>
      </button>

      {/* 4. 真实意式咖啡机细腻上升热气动效（left: 80.5%, top: 42%） */}
      <div
        aria-hidden="true"
        style={{
          left: '80.5%',
          top: '42%',
          width: '3.2%',
          height: '8.5%',
        }}
        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 overflow-visible"
      >
        <svg viewBox="0 0 32 42" className="w-full h-full overflow-visible">
          <path
            d="M10 38 C7 31, 13 24, 9 16 C7 11, 10 6, 11 3"
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.82"
            strokeWidth="2.1"
            strokeLinecap="round"
            className="office-steam-wisp-1"
          />
          <path
            d="M16.5 39 C19.5 31, 14 23, 17.5 15 C19 10, 16 5, 15.5 2"
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.72"
            strokeWidth="1.9"
            strokeLinecap="round"
            className="office-steam-wisp-2"
          />
          <path
            d="M23 37 C20.5 30, 25.5 24, 22 17 C20.5 13, 22.5 8, 23 5"
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.64"
            strokeWidth="1.7"
            strokeLinecap="round"
            className="office-steam-wisp-3"
          />
        </svg>
      </div>

      {/* 5. 东侧咖啡圆地毯协作高光（仅 isHuddleActive 时点亮，徽标置于右侧沙发上方避开脚底名牌） */}
      {isHuddleActive && (
        <>
          <div
            aria-hidden="true"
            style={{
              left: '58%',
              top: '68%',
              width: '27%',
              height: '18%',
            }}
            className="pointer-events-none absolute"
          >
            <div
              className="office-huddle-active absolute inset-0 rounded-[50%]"
              style={{
                border: '1.5px dashed rgba(124, 58, 237, 0.5)',
                background:
                  'radial-gradient(ellipse at center, rgba(139, 92, 246, 0.12) 0%, rgba(251, 191, 36, 0.06) 65%, rgba(139, 92, 246, 0) 100%)',
                boxShadow: '0 0 16px rgba(124, 58, 237, 0.18)',
              }}
            />
          </div>
          <span
            aria-hidden="true"
            style={{
              left: '86%',
              top: '60.5%',
            }}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 px-2 py-[2px] rounded-full bg-[#FAF6F0]/90 backdrop-blur-xs border border-violet-300/65 text-[9.5px] font-semibold text-violet-700 shadow-xs whitespace-nowrap"
          >
            咖啡角 · 内部协调中
          </span>
        </>
      )}

      {/* 6. 东侧咖啡茶几可选互动热区（点击触发咖啡角深聊/互动回调） */}
      {onCoffeeCornerClick && (
        <button
          type="button"
          onClick={onCoffeeCornerClick}
          title="点击咖啡角茶几，邀请伙伴们咖啡角深聊"
          aria-label="咖啡角茶几互动区"
          style={{
            left: '64%',
            top: '65%',
            width: '16%',
            height: '15%',
          }}
          className="group absolute rounded-full transition-all duration-200 hover:bg-amber-300/10 hover:ring-1 hover:ring-amber-400/45 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70 cursor-pointer flex items-center justify-center"
        >
          <span className="opacity-0 group-hover:opacity-100 transition-opacity px-2 py-[2px] rounded-full bg-[#FAF6F0]/92 backdrop-blur-xs border border-amber-300/65 text-[9.5px] font-semibold text-amber-900 shadow-xs whitespace-nowrap">
            ☕ 咖啡角深聊
          </span>
        </button>
      )}
    </div>
  );
}
