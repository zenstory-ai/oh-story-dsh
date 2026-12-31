/** Copies text, also on a page served without HTTPS, where browsers offer no `navigator.clipboard`. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* not offered or not allowed here; the older way may still work */ }
  const focused = document.activeElement;
  const box = document.createElement("textarea");
  box.value = text;
  box.readOnly = true;
  box.style.cssText = "position:fixed;top:0;left:0;opacity:0;";
  document.body.append(box);
  box.focus({ preventScroll: true });
  box.select();
  try { return document.execCommand("copy"); }
  catch { return false; }
  finally {
    box.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
  }
}
