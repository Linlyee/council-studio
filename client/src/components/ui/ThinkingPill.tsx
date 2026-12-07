import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Sparkles } from 'lucide-react';

interface ThinkingPillProps {
  reasoningText: string;
  isStreaming: boolean;
  startedAtMs?: number;
  latencyMs?: number;
  defaultOpen?: boolean;
}

/**
 * AI 思维链液态流光胶囊 (AI Thinking Shimmer Pill)
 * 折叠态：亮色玻璃胶囊 + 45° 斜向冷银/冰蓝扫光 + 实时等宽计时秒表
 * 展开态：内嵌黑曜石暗色精密推理日志面板 (#090B10)
 */
export function ThinkingPill({
  reasoningText,
  isStreaming,
  startedAtMs,
  latencyMs,
  defaultOpen = false,
}: ThinkingPillProps) {
  const [expanded, setExpanded] = useState(defaultOpen);
  const [elapsedSec, setElapsedSec] = useState<number>(0);

  useEffect(() => {
    if (!isStreaming) return;
    const origin = startedAtMs ?? Date.now();
    const tick = () => {
      setElapsedSec(Math.max(0.1, (Date.now() - origin) / 1000));
    };
    tick();
    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, [isStreaming, startedAtMs]);

  const hasContent = reasoningText.trim().length > 0;
  if (!hasContent && !isStreaming) return null;

  const durationText = isStreaming
    ? `${elapsedSec.toFixed(1)}s`
    : latencyMs && latencyMs > 0
      ? `${(latencyMs / 1000).toFixed(1)}s`
      : '完成';

  const stepLines = reasoningText
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <div className="my-2">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        data-active={isStreaming ? 'true' : 'false'}
        className="optical-shimmer-pill inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:border-sky-400/50 transition-colors max-w-full"
      >
        <span className="relative flex items-center justify-center w-3.5 h-3.5 shrink-0">
          {isStreaming ? (
            <>
              <span className="optical-nucleus-ring absolute inset-0 rounded-full border border-sky-400/70" />
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
            </>
          ) : (
            <Sparkles className="w-3 h-3 text-blue-600/80" />
          )}
        </span>

        <span className="text-slate-800 font-medium truncate">
          {isStreaming ? '深度思考中 · Reasoning' : '思维链 · Reasoned'}
        </span>

        <span className="font-mono tabular-nums text-[10.5px] text-slate-500 px-1.5 py-0.5 rounded-full bg-slate-100/90">
          {durationText}
        </span>

        {hasContent ? (
          <span className="text-slate-400 text-[10px] font-mono tabular-nums hidden sm:inline">
            {stepLines.length} 步
          </span>
        ) : null}

        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {expanded ? (
        <div className="mt-2 obsidian-stage rounded-xl p-3 text-slate-200 animate-subtle-in">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
            <div className="flex items-center gap-2 text-[10.5px] font-mono text-sky-300/90 uppercase tracking-wider">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  isStreaming ? 'bg-sky-400 animate-pulse' : 'bg-emerald-400'
                }`}
              />
              CHAIN OF THOUGHT · ISOLATED CHANNEL
            </div>
            <span className="text-[10px] font-mono text-slate-400 tabular-nums">
              已隔离，不污染下游上下文
            </span>
          </div>
          <div className="font-mono text-[11.5px] leading-relaxed text-slate-300 whitespace-pre-wrap max-h-56 overflow-y-auto pr-1">
            {reasoningText || '正在汇聚推理路径...'}
            {isStreaming ? <span className="optical-caret" /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
