// WebKitGTK has no `requestIdleCallback`. Without it CodeMirror parses in the background in blocks
// of 100 ms, which stalls typing. With it, a block ends after 25 ms. CodeMirror looks for it when
// it loads, so this belongs in the start-up chunk: inside the editor chunk the bundler puts it
// after CodeMirror.
if (!("requestIdleCallback" in globalThis)) {
  globalThis.requestIdleCallback = (callback) =>
    window.setTimeout(() => {
      const end = performance.now() + 5;
      const timeRemaining = () => Math.max(0, end - performance.now());
      callback({ didTimeout: false, timeRemaining });
    }, 1);
  globalThis.cancelIdleCallback = (id) => clearTimeout(id);
}

export {};
