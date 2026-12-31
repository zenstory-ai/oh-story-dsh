import { useState } from "react";

/**
 * Whether the running Session is making this project. One write lasts a moment and a check or a
 * voice-over writes nothing for minutes, so a change to the project counts until the Session stops.
 * `files` is a key of the project's files on disk, `writing` whether a write to them is under way.
 */
export function useProjectInWork(id: string | undefined, files: string, writing: boolean, sessionRunning: boolean): boolean {
  const [work, setWork] = useState({ id, files, touched: false });
  const touched = sessionRunning && (writing || (work.id === id && (work.touched || work.files !== files)));
  if (work.id !== id || work.files !== files || work.touched !== touched) setWork({ id, files, touched });
  return touched;
}
