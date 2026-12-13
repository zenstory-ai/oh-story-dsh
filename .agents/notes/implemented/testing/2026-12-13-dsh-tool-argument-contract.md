# Agent Note: 钩子读取的 DSH 工具参数名按每条宿主线的已安装 schema 校验

Status: implemented

## Problem

插件的写作门禁、拆文助手围栏与写后提醒从 DSH 工具调用的 `arguments` 里按名字取路径：`write`/`edit` 的 `file_path`、`apply_patch` 的补丁正文、`str_replace_editor` 的 `command` 与 `path`。这些名字原先散写在 `native-hooks.ts` 里，单测用的是手写参数，从不对照 DSH 实际注册的 schema。0.1.29 起插件把 `apply_patch` 的参数读成 `patch`（DSH 用 `input`），门禁对 `apply_patch` 写正文完全失效，单测全绿，直到架构评审 H1 才被发现（修复见 `process/2026-12-13-sync-drama-0.14.1-and-dsh-0.3.0-rc.1.md`）。

## Decision

- 新增 `src/tool-arguments.ts`，集中声明钩子读取的参数名：`MUTATION_TOOL_ARGUMENTS`（`write`/`edit` → `file_path`，`apply_patch` → `input`，`str_replace_editor` → `command`、`path`）、`SKILL_TOOL_ARGUMENTS`（`skill` → `name`），以及 `str_replace_editor` 的写命令 `create`/`str_replace`/`insert` 与只读命令 `view`。`native-hooks.ts` 与 `skill-shadowing.ts` 只通过这张表取参数。
- `toolArgumentContractProblems(installed)` 对照一组已安装工具 schema 列出问题：工具缺失、参数缺失、`str_replace_editor` 的 `command` 枚举缺少已知命令，或出现插件既不算写也不算读的新命令（新命令必须先归类，否则围栏可能放过它）。
- 读取已安装 schema 的方式（`tests/support/installed-tool-schemas.ts`）：从给定项目根 `createRequire`，对 `@deepseek-ai/dsh-tool-fs`、`dsh-tool-str-replace-editor`、`dsh-tool-skill` 各执行一次 `apply`，传入只记录 `tools.register` 的惰性 Context；`dsh-tool-fs` 的 `apply_patch` 默认关闭，按 Config `{ applyPatch: true }` 打开。三个包作为 devDependencies 加入插件（默认线版本），兼容项目 `compat/hosts/<line>` 由 `hosts:write` 自动镜像。三条线（0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.1）实测参数名一致：`write{file_path,content}`、`edit{file_path,old_string,new_string,…}`、`apply_patch{input}`、`str_replace_editor{command∈[view,create,str_replace,insert],path,…}`、`skill{name}`。
- 两处执行：`tests/tool-argument-contract.test.ts` 对默认线运行，并用合成 schema 覆盖改名、`undo_edit` 新命令、工具缺失三种失败；`scripts/typecheck-hosts.ts` 在每条非默认线的类型检查通过后，对该线兼容项目里安装的包运行同一检查，任一问题让 `pnpm typecheck:hosts`（进而 `pnpm verify`）失败。

## Alternatives considered

- **只在打包冒烟里断言**：冒烟每条线约六分钟且只在 CI 的集成 Job 跑，问题会晚一层暴露；schema 检查只需加载三个包，放进 `verify` 成本很低。
- **从 `.d.ts` 读参数类型**：工具参数在运行时由 Schemastery 定义，类型文件只给出 `ToolDefinition`，不含字段名；直接执行 `apply` 拿到的就是 DSH 运行时实际校验的 schema。

## Consequences

- DSH 改名任一被读取的参数，或给 `str_replace_editor` 加命令，`pnpm verify` 在对应线上失败，并指出工具与字段。
- 新增对 DSH 工具包 `apply` 行为的测试依赖：若某线的工具包改为需要更多服务才能注册，`installedToolSchemas` 的惰性 Context 需要补桩，失败会直接报出而不是静默通过。

## Verification

- 临时把 `apply_patch` 改回 `{ patch: "patch" }`：`tests/tool-argument-contract.test.ts` 失败，`pnpm typecheck:hosts next` 报 `DSH "apply_patch" has no "patch" argument`；还原后两者通过。
- `pnpm typecheck:hosts`：alpha 与 next 两线均输出「type-checks and the tool argument contract holds」。
