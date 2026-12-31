/**
 * File names of a video project, shared by the Host projection and the Studio.
 *
 * Video Recap leaves names to the Agent, which numbers its second pass: `timeline_v2.json`,
 * `check_v2.json` and `<film>_v2.mp4` next to the first ones.
 */

const NUMBERED_RECORD = /^(timeline|check)(?:[-_. ][^/]+|\d+)\.json$/iu;
const BACKUP_NAME = /(?:^|[-_.\s])(?:prev|previous|old|backup|bak)(?=$|[-_.\s\d])|备份|旧版|旧片|上一版/iu;

/** `timeline_v2.json` is a `timeline.json`, `check_v2.json` a `check.json`; any other name is itself. */
export function videoRecordName(name: string): string {
  const kind = NUMBERED_RECORD.exec(name)?.[1]?.toLowerCase();
  return kind === undefined ? name : `${kind}.json`;
}

/** What tells `timeline_v2.json` from `timeline.json` on screen: ` v2`. */
export function videoRecordSuffix(name: string): string {
  const base = videoRecordName(name);
  if (base === name) return "";
  return ` ${name.slice(base.length - ".json".length, -".json".length).replace(/^[-_. ]+/u, "")}`;
}

/** `film` before `film_v2` before `film_v10`; the extension would otherwise decide. */
export function compareVideoNames(left: string, right: string): number {
  return left.replace(/\.[^./]+$/u, "").localeCompare(right.replace(/\.[^./]+$/u, ""), "zh-Hans-CN", { numeric: true });
}

/** A copy the Agent set aside before redoing a film (`prev_v2.mp4`, `out/backup/final.mp4`). */
export function isVideoBackup(relativePath: string): boolean {
  return relativePath.split("/").some((part) => BACKUP_NAME.test(part.replace(/\.[^.]+$/u, "")));
}

/** Footage, overlays and sound that `export_jianying.py` copied into an editor draft. */
export function isEditorDraftMedia(path: string): boolean {
  return path.includes("/Resources/local/");
}

/** Whether a film carries the number or name of a timeline: `final_v2` that of `timeline_v2.json`. */
export function sharesVideoPass(film: string, timeline: string): boolean {
  const words = (name: string): readonly string[] => name.toLowerCase().match(/\p{N}+|\p{L}+/gu) ?? [];
  const pass = words(videoRecordSuffix(timeline));
  return pass.length > 0 && words(film.replace(/\.[^.]+$/u, "")).slice(-pass.length).join(" ") === pass.join(" ");
}

/** Markdown that stands directly in the project folder or in `work/`, where the creator can find it. */
export function isVideoNote(relativePath: string): boolean {
  return /^(?:work\/)?[^/]+\.md$/iu.test(relativePath);
}
