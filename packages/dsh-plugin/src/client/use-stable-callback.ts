import { useCallback, useLayoutEffect, useRef } from "react";

/** A callback whose identity never changes but which always runs the latest render's closure. */
export function useStableCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  return useCallback((...args: Args) => latest.current(...args), []);
}
