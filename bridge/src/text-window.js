// 长文本分页窗口：工具只把一段正文喂给模型，避免一次塞满上下文。
export const DEFAULT_WINDOW = 6000;
export const MAX_WINDOW = 20000;

export function sliceWindow(text, offset = 0, limit = DEFAULT_WINDOW) {
  const full = String(text ?? '');
  const total = full.length;
  const lim = Math.max(200, Math.min(MAX_WINDOW, Number(limit) || DEFAULT_WINDOW));
  const start = Math.max(0, Math.min(total, Math.floor(Number(offset) || 0)));
  const end = Math.min(total, start + lim);
  return {
    offset: start,
    total,
    nextOffset: end < total ? end : null,
    text: full.slice(start, end),
    done: end >= total,
  };
}
