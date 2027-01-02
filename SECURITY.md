# Security Policy

## Supported versions

Security fixes land on the latest published `@oh-story/dsh` release. Report issues against `main`.

## Reporting a vulnerability

Please do not open a public issue for a suspected vulnerability. Use GitHub's private
[Report a vulnerability](https://github.com/zenstory-ai/oh-story-dsh/security/advisories/new)
form instead. Include the DSH version, the plugin version, and a reproduction. We aim to
acknowledge within 72 hours.

Vulnerabilities in DeepSeek Harness itself belong to the
[upstream project](https://github.com/deepseek-ai/deepseek-harness).

## Trust boundary

`@oh-story/dsh` runs as a Cordis plugin inside a DSH process. DSH owns models, credentials, sandbox policy, tool permissions, and approvals. The plugin opens no network listener of its own and starts no second agent runtime. Media preflight reports readiness and source without returning values. The authenticated media settings route accepts only allowlisted names. DSH stores these settings across projects and may share them with model profiles. Use trusted provider endpoints, as the local media scripts can send credentials to those endpoints. The media tool refuses to send a key from outside the project to an endpoint supplied by the project’s `.env`. It also rejects `OH_STORY_DRAMA_ADAPTER_CONFIG` from that file. Explicitly export a trusted adapter configuration path before starting DSH.

The plugin registers `/api/oh-story/*` on DSH Connection and serves isolated game previews under `/oh-story/game-preview/`.

- **Browser trust.** API requests inherit DSH Connection authentication and Host, `Origin`, and Fetch Metadata checks. DSH manages trusted authorities through `client-connection.trustedHosts`. Generated-game previews additionally allow isolated document navigation under a trusted Host and apply a restrictive CSP to preview responses.
- **Session scoping.** Workspace paths come from the DSH Session, never from a request-supplied working directory. Child-Agent Sessions receive no editor route.
- **Path containment.** Creative file access uses an allowlist of directories and extensions covering the documented novel, short-drama, `game-adaptations`, and `video-recaps` roots. The current Agent's DSH `FileSystem` resolves paths and verifies containment inside its workspace. Workspace game-preview assets are confined to that game's `build/app` directory; media previews are extension-allowlisted and read-only.
- **Concurrent writes.** Reads return the DSH filesystem's opaque version. Writes pass that version to atomic `replaceIfVersion` under the current Session's sandbox policy, rejecting stale saves instead of overwriting concurrent changes.
- **Public archetype catalog.** Opening the novel workbench's optional **Archetypes / 原型灵感** drawer (`GET /api/oh-story/archetypes`) makes a read-only HTTPS `GET` from the DSH Host to public static resources on `https://zenstory.ai` (`/org/archetypes/search-index.json` and `/zh/research/<mode>/<slug>.md`) and caches them locally (24h TTL; override path via `ZENSTORY_ARCHETYPES_CACHE_DIR`), without sending any manuscript text, workspace paths, or credentials.

## Bundled upstream content

Oh Story's login/CDP rank scrapers and the standalone dashboard servers from Drama Skills and
`video-recap-skills` are excluded during synchronization, and the build fails if any of them
reappear in the release bundle. The two scan Skills ship DSH-native instructions that use only
visible tools and do not bypass captchas, paywalls, or access controls.
