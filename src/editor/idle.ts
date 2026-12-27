/** Whether the webview has `requestIdleCallback` itself. */
export const hasIdleCallback = "requestIdleCallback" in globalThis;

// Without this function CodeMirror parses in the background in blocks of 100 ms, which stalls
// typing. With it, a block ends after 25 ms. Must load before CodeMirror.
if (!hasIdleCallback) {
  globalThis.requestIdleCallback = (callback) =>
    window.setTimeout(() => {
      const end = performance.now() + 5;
      const timeRemaining = () => Math.max(0, end - performance.now());
      callback({ didTimeout: false, timeRemaining });
    }, 1);
  globalThis.cancelIdleCallback = (id) => clearTimeout(id);
}
