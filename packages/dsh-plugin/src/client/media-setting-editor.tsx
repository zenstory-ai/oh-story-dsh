import { useEffect, useId, useRef, useState } from "react";
import type { MediaSettingState } from "../media-credentials.js";
import { ohStoryEndpointUrl } from "./workbench-ui.js";

const MEDIA_SETTINGS_CHANGED = "oh-story:media-settings-changed";

function notifyMediaSettingsChanged(name: string): void {
  if (typeof window.BroadcastChannel === "undefined") {
    window.dispatchEvent(new CustomEvent(MEDIA_SETTINGS_CHANGED, { detail: name }));
    return;
  }
  // The sender is separate from the panel listeners, so this reaches the current tab as well.
  const sender = new window.BroadcastChannel(MEDIA_SETTINGS_CHANGED);
  sender.postMessage(name);
  sender.close();
}

export function useMediaSettingsRefresh(refresh: () => void, settings: Readonly<Record<string, MediaSettingState>> | undefined): void {
  useEffect(() => {
    const changed = (name: unknown) => {
      if (typeof name === "string" && (settings === undefined || Object.hasOwn(settings, name))) refresh();
    };
    const channel = typeof window.BroadcastChannel === "undefined" ? undefined : new window.BroadcastChannel(MEDIA_SETTINGS_CHANGED);
    if (channel) channel.onmessage = (event) => { changed(event.data); };
    const onChange = (event: Event) => { changed((event as CustomEvent<string>).detail); };
    window.addEventListener(MEDIA_SETTINGS_CHANGED, onChange);
    window.addEventListener("focus", refresh);
    return () => {
      channel?.close();
      window.removeEventListener(MEDIA_SETTINGS_CHANGED, onChange);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh, settings]);
}

export function MediaSettingsHelp({ writable }: { readonly writable: boolean }) {
  return <p className="oh-media-settings-help">
    DeepSeek 对话模型不能直接生成图片、视频或语音，这些内容由媒体供应商生成。DSH「设置 → 模型」中保存的同名 Key（如 <code>OPENAI_API_KEY</code>）也会生效。
    {writable
      ? " 保存在本机 DSH 的配置由各工作台及使用同名配置的模型共享，即刻覆盖启动环境变量。移除后，如有同名环境变量则继续使用。请只填写可信的供应商地址。"
      : " 当前 DSH 无法在工作台保存，请在启动 DSH 前设置环境变量。"}
  </p>;
}

export function MediaSettingEditor({ name, state, writable, label, note }: {
  readonly name: string;
  readonly state: MediaSettingState;
  readonly writable: boolean;
  readonly label?: string;
  readonly note?: string;
}) {
  const inputId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const source = state.source === undefined ? "未配置" : state.source === "stored" ? "已保存到 DSH" : "环境变量";
  const publicLabel = label ?? name;
  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);

  async function change(action: "save" | "remove", value?: string): Promise<void> {
    setFailed(false);
    setPending(true);
    try {
      const response = await fetch(ohStoryEndpointUrl("media-settings"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, name, value })
      });
      if (!response.ok) throw new Error("Media setting update failed");
      const result = await response.json() as { settings: Record<string, MediaSettingState> };
      if (result.settings[name] === undefined) throw new Error("Media setting status missing");
      if (input.current !== null) input.current.value = "";
      setEditing(false);
      trigger.current?.focus();
      notifyMediaSettingsChanged(name);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return <div className="oh-media-setting" data-media-setting={name}>
    <div className="oh-media-setting-summary">
      {publicLabel !== name && <strong>{publicLabel}</strong>}
      <code>{name}</code>
      <output aria-live="polite">{source}{!state.configured && state.source && " · 请设置有效的可信地址"}{!writable && " · 只读"}</output>
      {writable && <button
        type="button" ref={trigger} aria-expanded={editing}
        aria-label={`${state.configured ? "编辑" : "设置"} ${name}`}
        aria-disabled={pending || undefined}
        onClick={() => {
          if (pending) return;
          setFailed(false);
          setEditing((current) => !current);
        }}
      >{state.configured ? "编辑" : "设置"}</button>}
    </div>
    {note !== undefined && note !== "" && <div className="oh-media-setting-note">{note}</div>}
    {writable && editing && <form className="oh-media-setting-form" onSubmit={(event) => {
      event.preventDefault();
      const value = input.current?.value;
      if (pending) return;
      if (value === undefined || value.trim() === "") {
        setFailed(true);
        return;
      }
      void change("save", value);
    }}>
      <label htmlFor={inputId}>{`输入新的 ${name}`}</label>
      <div className="oh-media-setting-controls">
        <input id={inputId} ref={input} type={state.secret ? "password" : "text"}
          autoComplete={state.secret ? "new-password" : "off"} spellCheck={false}
          required maxLength={4096} readOnly={pending} />
        <button type="submit" disabled={pending}>{pending ? "处理中…" : "保存"}</button>
        {state.source === "stored" && <button
          type="button" disabled={pending} aria-label={`移除 ${name}`}
          onClick={() => { void change("remove"); }}
        >移除</button>}
        <button type="button" disabled={pending} onClick={() => { setEditing(false); trigger.current?.focus(); }}>取消</button>
      </div>
      {failed && <div role="alert">配置未能更新，请检查输入后重试。{(name.endsWith("_URL") || name.endsWith("_ENDPOINT")) && "请输入不含用户名和密码的 HTTP(S) 地址，短剧接口须使用不带查询参数或片段的 HTTPS 地址。"}</div>}
    </form>}
  </div>;
}
