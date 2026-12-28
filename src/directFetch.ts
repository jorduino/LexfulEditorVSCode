/**
 * VS Code replaces `fetch` with a version that adds proxy and certificate support, and
 * on some machines that version hangs forever. VS Code keeps the original under this
 * undocumented name, so use it when it's there. The catch is that it won't work on a
 * network that can only reach the internet through a proxy.
 */
export function directFetch(): typeof fetch {
  return (globalThis as { __vscodeOriginalFetch?: typeof fetch }).__vscodeOriginalFetch ?? fetch;
}
