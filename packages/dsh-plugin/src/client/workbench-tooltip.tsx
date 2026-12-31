import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";

/** DSH opens an action's tooltip half a second after the pointer arrives. */
const HOVER_DELAY_MS = 500;
const VIEWPORT_MARGIN = 12;

export type TooltipSide = "top" | "bottom" | "left" | "right";

const OPPOSITE: Readonly<Record<TooltipSide, TooltipSide>> = { top: "bottom", bottom: "top", left: "right", right: "left" };

/** DSH's placement: the wanted side, its opposite, then the other axis; clamped to the window when none fits. */
export function placeTooltip(
  anchor: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  bubble: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
  side: TooltipSide
): { readonly left: number; readonly top: number } {
  const maxLeft = viewport.width - VIEWPORT_MARGIN - bubble.width;
  const maxTop = viewport.height - VIEWPORT_MARGIN - bubble.height;
  const clampX = (left: number): number => Math.max(VIEWPORT_MARGIN, Math.min(left, maxLeft));
  const clampY = (top: number): number => Math.max(VIEWPORT_MARGIN, Math.min(top, maxTop));
  const middleX = clampX((anchor.left + anchor.right - bubble.width) / 2);
  const middleY = clampY((anchor.top + anchor.bottom - bubble.height) / 2);
  const positions: Readonly<Record<TooltipSide, { readonly left: number; readonly top: number }>> = {
    top: { left: middleX, top: anchor.top - 8 - bubble.height },
    bottom: { left: middleX, top: anchor.bottom + 8 },
    left: { left: anchor.left - 10 - bubble.width, top: middleY },
    right: { left: anchor.right + 10, top: middleY }
  };
  const others: readonly TooltipSide[] = side === "top" || side === "bottom" ? ["right", "left"] : ["bottom", "top"];
  const fits = [side, OPPOSITE[side], ...others].map((candidate) => positions[candidate]).find(({ left, top }) =>
    left >= VIEWPORT_MARGIN && top >= VIEWPORT_MARGIN && left <= maxLeft && top <= maxTop);
  return fits ?? { left: clampX(positions[side].left), top: clampY(positions[side].top) };
}

interface AnchorProps {
  readonly "aria-describedby"?: string | undefined;
  readonly onPointerEnter?: ((event: React.PointerEvent<HTMLElement>) => void) | undefined;
  readonly onPointerLeave?: ((event: React.PointerEvent<HTMLElement>) => void) | undefined;
  readonly onClick?: ((event: React.MouseEvent<HTMLElement>) => void) | undefined;
  readonly onFocus?: ((event: React.FocusEvent<HTMLElement>) => void) | undefined;
  readonly onBlur?: ((event: React.FocusEvent<HTMLElement>) => void) | undefined;
}

export interface WorkbenchTooltipProps {
  readonly label: string;
  /** One keycap per entry, e.g. `["⌘", "S"]`. */
  readonly keys?: readonly string[] | undefined;
  readonly side?: TooltipSide | undefined;
  /** For a button whose only purpose is this explanation: a click or tap opens the bubble, the next one closes it. */
  readonly opensOnClick?: boolean | undefined;
  /** One element that takes DOM handlers; its own handlers run first. */
  readonly children: ReactElement<AnchorProps>;
}

/**
 * DSH's tooltip for a workbench control: after 500ms of hover, at once on keyboard focus, gone on
 * click, Escape, a press elsewhere or when both hover and focus have left. It replaces `title`, so an icon-only anchor
 * still needs its own `aria-label`.
 *
 * The bubble is a manual popover: the top layer keeps scrolling panes from clipping it, and it is
 * mounted on the anchor's dialog or workbench root rather than beside the anchor, where the
 * workbench sheets' descendant rules would restyle it.
 */
export function WorkbenchTooltip({ label, keys = [], side = "bottom", opensOnClick = false, children }: WorkbenchTooltipProps) {
  const id = useId();
  const bubble = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const wanted = useRef({ hover: false, focus: false });
  const [anchor, setAnchor] = useState<HTMLElement>();

  const show = (element: HTMLElement, delay: number): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setAnchor(element); }, delay);
  };
  const dismiss = (): void => {
    clearTimeout(timer.current);
    wanted.current = { hover: false, focus: false };
    setAnchor(undefined);
  };
  const leave = (trigger: "hover" | "focus"): void => {
    wanted.current[trigger] = false;
    if (!wanted.current.hover && !wanted.current.focus) dismiss();
  };

  useEffect(() => () => { clearTimeout(timer.current); }, []);

  useLayoutEffect(() => {
    const element = bubble.current;
    if (anchor === undefined || element === null) return;
    element.showPopover();
    const { left, top } = placeTooltip(anchor.getBoundingClientRect(), element.getBoundingClientRect(), { width: globalThis.innerWidth, height: globalThis.innerHeight }, side);
    element.style.left = `${String(left)}px`;
    element.style.top = `${String(top)}px`;
  }, [anchor, label, keys.length, side]);

  useEffect(() => {
    if (anchor === undefined) return;
    // Escape is not consumed: it still does what it would have done without the bubble.
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === "Escape") dismiss(); };
    // After a tap there is no hover to leave, and Safari gives the button no focus to lose.
    const onPointerDown = (event: PointerEvent): void => { if (!anchor.contains(event.target as Node)) dismiss(); };
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [anchor]);

  const own = children.props;
  return <>
    {cloneElement(children, {
      "aria-describedby": anchor === undefined ? own["aria-describedby"] : [own["aria-describedby"], id].filter(Boolean).join(" "),
      onPointerEnter: (event) => {
        own.onPointerEnter?.(event);
        if (event.pointerType === "touch") return;
        wanted.current.hover = true;
        if (anchor === undefined) show(event.currentTarget, HOVER_DELAY_MS);
      },
      onPointerLeave: (event) => {
        own.onPointerLeave?.(event);
        leave("hover");
      },
      onClick: (event) => {
        own.onClick?.(event);
        if (opensOnClick && anchor === undefined) show(event.currentTarget, 0);
        else dismiss();
      },
      onFocus: (event) => {
        own.onFocus?.(event);
        if (!event.currentTarget.matches(":focus-visible")) return;
        wanted.current.focus = true;
        clearTimeout(timer.current);
        setAnchor(event.currentTarget);
      },
      onBlur: (event) => {
        own.onBlur?.(event);
        leave("focus");
      }
    })}
    {anchor !== undefined && createPortal(
      <span ref={bubble} id={id} className="oh-tooltip" role="tooltip" popover="manual">
        <span>{label}</span>
        {keys.length > 0 && <span className="oh-tooltip-keys">{keys.map((key) => <kbd key={key}>{key}</kbd>)}</span>}
      </span>,
      anchor.closest("dialog, .oh-story-split-surface") ?? anchor.parentElement ?? anchor
    )}
  </>;
}
