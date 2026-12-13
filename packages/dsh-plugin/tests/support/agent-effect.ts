/**
 * A stand-in for Cordis `ctx.effect` on a mock Agent Context: it runs the effect body at once and
 * collects the disposers it returns or yields; the returned disposer runs them in reverse order once.
 */
export function agentEffect(): { readonly effect: (execute: () => unknown) => () => Promise<void>; readonly live: () => number } {
  let live = 0;
  const effect = (execute: () => unknown): (() => Promise<void>) => {
    const result = execute();
    const disposers: (() => unknown)[] = [];
    if (typeof result === "function") disposers.push(result as () => unknown);
    else if (result !== null && typeof result === "object" && Symbol.iterator in result) {
      for (const value of result as Iterable<unknown>) if (typeof value === "function") disposers.push(value as () => unknown);
    }
    live += 1;
    let disposed = false;
    return async () => {
      if (disposed) return;
      disposed = true;
      live -= 1;
      for (const dispose of disposers.reverse()) await dispose();
    };
  };
  return { effect, live: () => live };
}
