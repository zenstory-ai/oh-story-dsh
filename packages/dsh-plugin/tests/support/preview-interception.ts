/**
 * Boot DSH's real `WebServer` with a deny-everything `webserver/authorize` listener, mount the
 * plugin's routes, and request a game preview. DSH 0.2.3-alpha.4 and later admit every named route
 * through `webserver/authorize` before it runs, refusing a cross-site preview subresource; the
 * plugin intercepts `/oh-story/game-preview/*` on the `webserver/request` waterfall, which runs
 * first. On 0.2.2-rc.5 neither event exists and the anonymous prefix route answers.
 *
 * Either way the plugin's own handler must answer: with no live Session that is its JSON 409
 * (`oh-story/session-not-live`), never DSH's bare `forbidden`. The default line runs this from
 * `tests/preview-interception.test.ts`; `scripts/typecheck-hosts.ts` runs it against every other
 * host line's installed `@deepseek-ai/dsh-host-webserver`.
 */
import { Context } from "@deepseek-ai/cordis";
import WebServer from "@deepseek-ai/dsh-host-webserver";
import { createPreviewTokenSecret, mintPreviewToken, registerWorkspaceRoute } from "../../src/workspace-route.js";

export async function previewInterceptionProblems(): Promise<string[]> {
  const ctx = new Context();
  const problems: string[] = [];
  // Undeclared on 0.2.2-rc.5 (inert there); on later lines it denies every named route.
  (ctx.on as (event: string, listener: () => unknown) => () => void)("webserver/authorize", () => ({ kind: "deny", status: 403 }));
  const secret = createPreviewTokenSecret();
  ctx.plugin(WebServer, { host: "127.0.0.1", port: 0 });
  await new Promise<void>((accept, reject) => {
    const timer = setTimeout(() => { reject(new Error("the webServer service did not start")); }, 10_000);
    void ctx.inject(["webServer"], (child) => {
      registerWorkspaceRoute(child, { maxBytes: () => 65_536, fileLimit: () => 1_000, previewTokenSecret: secret });
      clearTimeout(timer);
      accept();
    });
  });
  try {
    // The listener binds in Service.init; wait until it reports its port.
    const started = Date.now();
    while (ctx.webServer.port === undefined && Date.now() - started < 10_000) await new Promise((wait) => setTimeout(wait, 20));
    const port = ctx.webServer.port;
    if (port === undefined) return ["the webServer never bound a port"];
    const authority = `127.0.0.1:${String(port)}`;
    const token = mintPreviewToken(secret, { sessionId: "sess-1", root: "game-adaptations/demo", host: authority });
    const response = await fetch(`http://${authority}/oh-story/game-preview/${token}/main.js`, {
      headers: { origin: "null", "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", "sec-fetch-dest": "script" }
    });
    const body = await response.text();
    if (response.status !== 409 || !body.includes("oh-story/session-not-live")) {
      problems.push(`a cross-site game-preview subresource was answered ${String(response.status)} ${JSON.stringify(body.slice(0, 120))} instead of by the plugin's preview handler`);
    }
    // A path outside the preview passes on to DSH: the plugin does not swallow foreign requests.
    const foreign = await fetch(`http://${authority}/oh-story/other`);
    if (foreign.status === 409) problems.push("the plugin answered a request outside /oh-story/game-preview/");
    return problems;
  } finally {
    await ctx.fiber.dispose();
  }
}
