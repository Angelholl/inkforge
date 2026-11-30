// jsdom 25 的 AbortSignal 无 any（真实三运行面均原生支持）：测试环境补最小实现，业务代码保持照抄
if (typeof AbortSignal.any !== 'function') {
  Object.assign(AbortSignal, {
    any(signals: AbortSignal[]): AbortSignal {
      const ac = new AbortController();
      for (const s of signals) {
        if (s.aborted) {
          ac.abort(s.reason);
          break;
        }
        s.addEventListener('abort', () => ac.abort(s.reason), { once: true });
      }
      return ac.signal;
    },
  });
}
