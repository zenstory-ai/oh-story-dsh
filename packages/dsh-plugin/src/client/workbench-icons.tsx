import type { ReactNode } from "react";

export interface WorkbenchIconProps {
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}

/** DSH's two stroke weights: medium for toolbar artwork, regular for close, carets and checks. */
const MEDIUM_STROKE = 1.3;
const REGULAR_STROKE = 1;

/** `oh-icon` keeps the stroke at its drawn width at every icon size (workbench-controls.css). */
function IconBase({ size = 16, stroke = MEDIUM_STROKE, className, children }: WorkbenchIconProps & { readonly stroke?: number; readonly children: ReactNode }) {
  return <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={stroke}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className === undefined ? "oh-icon" : `oh-icon ${className}`}
  >
    {children}
  </svg>;
}

/** The 24px, 1.5px drawings of the empty states. */
export function EmblemBase({ size = 24, className, children }: WorkbenchIconProps & { readonly children: ReactNode }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>{children}</svg>;
}

/** Circular reload arrow. */
export function RefreshIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M13.25 8a5.25 5.25 0 1 1-0.75-2.72" />
    <path d="M12.5 2.5v2.78H9.72" />
  </IconBase>;
}

/** Magnifier for a filter that is not open yet. */
export function SearchIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <circle cx="7" cy="7" r="4.25" />
    <path d="M10.25 10.25l3 3" />
  </IconBase>;
}

/** Two sheets for copying text. */
export function CopyIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <rect x="5.75" y="5.75" width="7.5" height="7.5" rx="1.5" />
    <path d="M10.25 3.25v-.5a1 1 0 0 0-1-1h-5.5a2 2 0 0 0-2 2v5.5a1 1 0 0 0 1 1h.5" />
  </IconBase>;
}

/** Clean cross for dismissing panels, notices, and collapsing the workbench. */
export function CloseIcon(props: WorkbenchIconProps) {
  return <IconBase stroke={REGULAR_STROKE} {...props}>
    <path d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5" />
  </IconBase>;
}

/** Six-lobe settings cog. */
export function SettingsIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M8.15 1.33h-.3a1.33 1.33 0 0 0-1.33 1.33v.12a1.33 1.33 0 0 1-.67 1.15l-.29.17a1.33 1.33 0 0 1-1.33 0l-.1-.05a1.33 1.33 0 0 0-1.82.49l-.15.25a1.33 1.33 0 0 0 .49 1.82l.1.07a1.33 1.33 0 0 1 .67 1.15v.34a1.33 1.33 0 0 1-.67 1.16l-.1.06a1.33 1.33 0 0 0-.49 1.82l.15.25a1.33 1.33 0 0 0 1.82.49l.1-.05a1.33 1.33 0 0 1 1.33 0l.29.17a1.33 1.33 0 0 1 .67 1.15v.12a1.33 1.33 0 0 0 1.33 1.33h.3a1.33 1.33 0 0 0 1.33-1.33v-.12a1.33 1.33 0 0 1 .67-1.15l.29-.17a1.33 1.33 0 0 1 1.33 0l.1.05a1.33 1.33 0 0 0 1.82-.49l.15-.26a1.33 1.33 0 0 0-.49-1.82l-.1-.05a1.33 1.33 0 0 1-.67-1.16v-.33a1.33 1.33 0 0 1 .67-1.16l.1-.06a1.33 1.33 0 0 0 .49-1.82l-.15-.25a1.33 1.33 0 0 0-1.82-.49l-.1.05a1.33 1.33 0 0 1-1.33 0l-.29-.17a1.33 1.33 0 0 1-.67-1.15v-.12a1.33 1.33 0 0 0-1.33-1.33Z" />
    <circle cx="8" cy="8" r="2" />
  </IconBase>;
}

/** Left-sidebar toggle icon (PanelLeft) matching DSH's navigation chrome. */
export function SidebarIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="2" />
    <path d="M6.25 2.75v10.5" />
  </IconBase>;
}

/** Right-sidebar toggle icon (PanelRight), symmetrical mirror of SidebarIcon. */
export function PanelRightIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="2" />
    <path d="M9.75 2.75v10.5" />
  </IconBase>;
}

/** Minimal 24px 1.5px linear open-book & spark emblem for the Novel empty hero. */
export function BookSparkIcon(props: WorkbenchIconProps) {
  return <EmblemBase {...props}>
    <path d="M2.75 7.5a1 1 0 0 1 1-1H8a3 3 0 0 1 3 3v10.25a2.25 2.25 0 0 0-2.25-2.25h-5a1 1 0 0 1-1-1V7.5Z" />
    <path d="M11 9.5a3 3 0 0 1 3-3h.75" />
    <path d="M19.25 11.5v5a1 1 0 0 1-1 1h-5A2.25 2.25 0 0 0 11 19.75" />
    <path d="M18.75 2.75l.65 2.35 2.35.65-2.35.65-.65 2.35-.65-2.35-2.35-.65 2.35-.65.65-2.35Z" />
  </EmblemBase>;
}

/** Minimal 24px 1.5px linear controller emblem for the Game empty state. */
export function GameSparkIcon(props: WorkbenchIconProps) {
  return <EmblemBase {...props}>
    <rect x="3" y="6.5" width="18" height="11" rx="4.5" />
    <path d="M8.5 10v4M6.5 12h4" />
    <circle cx="15.25" cy="11" r=".9" fill="currentColor" stroke="none" />
    <circle cx="17.5" cy="13" r=".9" fill="currentColor" stroke="none" />
  </EmblemBase>;
}

/** Subtle downward chevron for dropdown triggers. */
export function ChevronDownIcon({ size = 14, className }: WorkbenchIconProps) {
  return <IconBase size={size} stroke={REGULAR_STROKE} className={className}>
    <path d="M4.25 6.25L8 10l3.75-3.75" />
  </IconBase>;
}

/** Upward chevron for the move-earlier control. */
export function ChevronUpIcon({ size = 14, className }: WorkbenchIconProps) {
  return <IconBase size={size} stroke={REGULAR_STROKE} className={className}>
    <path d="M4.25 9.75L8 6l3.75 3.75" />
  </IconBase>;
}

/** Details about the current item. */
export function InfoIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 7.5v3.25" />
    <path d="M8 5.25v.01" />
  </IconBase>;
}

/** Rightward chevron for drill-in rows and collapsed disclosures. */
export function ChevronRightIcon({ size = 14, className }: WorkbenchIconProps) {
  return <IconBase size={size} stroke={REGULAR_STROKE} className={className}>
    <path d="M6.25 4.25L10 8l-3.75 3.75" />
  </IconBase>;
}

/** Previous step: chapter, segment, version. */
export function ArrowLeftIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M13 8H3M7 4L3 8l4 4" />
  </IconBase>;
}

/** Next step: chapter, segment, version. */
export function ArrowRightIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </IconBase>;
}

/** Add an item or zoom in. */
export function PlusIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M8 3.5v9M3.5 8h9" />
  </IconBase>;
}

/** Zoom out. */
export function MinusIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M3.5 8h9" />
  </IconBase>;
}

/** Solid play triangle for a node that plays. */
export function PlayIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path fill="currentColor" d="M5.75 4v8l6.5-4-6.5-4Z" />
  </IconBase>;
}

/** Enter fullscreen. */
export function FullscreenIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M5.75 2.5H3.5a1 1 0 0 0-1 1v2.25" />
    <path d="M10.25 2.5h2.25a1 1 0 0 1 1 1v2.25" />
    <path d="M13.5 10.25v2.25a1 1 0 0 1-1 1h-2.25" />
    <path d="M2.5 10.25v2.25a1 1 0 0 0 1 1h2.25" />
  </IconBase>;
}

/** Leave fullscreen. */
export function ExitFullscreenIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M5.75 2.5v2.25a1 1 0 0 1-1 1H2.5" />
    <path d="M10.25 2.5v2.25a1 1 0 0 0 1 1h2.25" />
    <path d="M10.25 13.5v-2.25a1 1 0 0 1 1-1h2.25" />
    <path d="M5.75 13.5v-2.25a1 1 0 0 0-1-1H2.5" />
  </IconBase>;
}

/** Minimal 24px 1.5px linear clapperboard emblem for the Drama empty states. */
export function ClapperIcon(props: WorkbenchIconProps) {
  return <EmblemBase {...props}>
    <path d="M3.75 10.5h16.5v7.25a2 2 0 0 1-2 2H5.75a2 2 0 0 1-2-2V10.5Z" />
    <path d="M3.75 10.5l-.7-2.7a1.5 1.5 0 0 1 1.07-1.84l12.6-3.37a1.5 1.5 0 0 1 1.84 1.06l.52 1.93L3.75 10.5Z" />
    <path d="M7.5 5.05l2.6 3.75M12.35 3.75l2.6 3.75" />
  </EmblemBase>;
}

/** Clean checkmark for active menu and listbox options. */
export function CheckIcon({ size = 14, className }: WorkbenchIconProps) {
  return <IconBase size={size} stroke={REGULAR_STROKE} className={className}>
    <path d="M3.5 8.5l3 3 6-6.5" />
  </IconBase>;
}

/** Four-point spark emblem for the Story Archetype Atlas inspiration drawer toggle. */
export function SparkIcon(props: WorkbenchIconProps) {
  return <IconBase {...props}>
    <path d="M8 2.25l1.35 3.65L13 7.25l-3.65 1.35L8 12.25 6.65 8.6 3 7.25l3.65-1.35L8 2.25Z" />
    <path d="M12.75 11.25v2.5M11.5 12.5h2.5" />
  </IconBase>;
}
