# Kimi Code Monitor (`kimi-code-monitor-gc` fork)

Quota & usage monitor for the **Kimi Code desktop client**: sidebar quota/pace panel, full-page **Models & Usage** dashboard, local handoff and cache-warmth helpers, on-demand desktop components (pet / file preview / full-text search), and a terminal status line (**CLI HUD**).

- **Primary repo (GitHub)**: [`GuoC90/kimi-code-monitor-gc`](https://github.com/GuoC90/kimi-code-monitor-gc)
- **Mirror (Gitee)**: [`guochao9002/kimi-code-monitor-gc`](https://gitee.com/guochao9002/kimi-code-monitor-gc)
- **中文 README**：[README.md](README.md)

> **Upstream & Fork Notice**
> - Independent fork of [`bfjnbvf/kimi-code-monitor`](https://github.com/bfjnbvf/kimi-code-monitor) by **十叶** (MIT License, `Copyright (c) 2026 十叶`). Fork base is upstream `v3.5.2` (merge commit `b976657`), later merged upstream `v3.7.3` (fork `3.7.3.1`); current desktop panel version is **`4.0.1.38`**.
> - This fork **removed the Chrome / Edge browser extension target completely** in `v4.0.1.14` and focuses on the **Kimi Code desktop client** (patch panel + dashboard + official-plugin toggle integration) and **CLI HUD**.
> - Community third-party patch, **not affiliated with or endorsed by Moonshot AI (月之暗面)**. See **Upstream, Citations & Sources** below for all origins and licenses.

## Features

- **Sidebar panel**: official 5-hour and monthly quota with countdowns, multi-channel rows (exact active-channel binding and pace markers), today's tokens and cache hit rate, DeepSeek spend/balance, and pet avatar.
- **"Models & Usage" dashboard**: per-channel pace cards, fixed today strip plus range stat cards (gross vs new tokens, cache savings), stacked trends, 140-day activity heatmap, sortable model/session tables with one-click session jump, and free drag/resize/hide module layout.
- **In-session bottom bar & handoff**: the bar below the composer **always shows cache warmth + compaction status on the left** (independent colors: warm-orange→amber→ice-blue gradient; compaction green/yellow for 0 / 1 times, red in alert mode for ≥2 times and neutral gray in non-alert idle). When an alert fires, the right side shows a **compact label** (e.g. monthly projection, 5h tight, near auto-compact, or start fresh) plus action buttons (`/compact` draft-only; local redacted handoff doc, never auto-sent). On narrow widths, the parenthetical idle suffix collapses first, then the whole right group wraps below. Turn footers optionally show step count / cache / output per reply.
- **Official plugin toggle integration**: `official-plugin/` provides `kimi.plugin.json` (`kcm-usage`) and `/kcm-usage:open` / `/kcm-usage:status` commands. Optional; the patch panel works without it.
- **On-demand components**: pet spritesheets, DOCX/DOC/Excel/media preview with history diff, and local `⌘K` full-text search (Python 3 standard library + SQLite FTS5 only, zero pip dependencies).
- **CLI HUD**: terminal status line for Kimi Code TUI (Node.js 20+).

## Installation (build from this repo)

Why source builds? `panel` and `skill` in this fork are **locally managed builds**, and `releases/**/*.zip` are excluded from Git by `.gitignore` (only `releases/registry.json` and `releases/SHA256SUMS` manifests are tracked). Building from this repository ensures you install **this fork**, not upstream `bfjnbvf/kimi-code-monitor` release archives.

### Desktop patch (macOS / Windows)

Requires **Node.js 20+** and npm on the machine doing the build (the installer itself can borrow the client-bundled Node at install time).

```bash
git clone https://github.com/GuoC90/kimi-code-monitor-gc.git
cd kimi-code-monitor-gc
npm ci
npm run pack:patch          # bundles panel payload from source into dist-patch/ and creates the desktop zip
bash dist-patch/install.sh  # macOS / Git Bash on Windows (or dist-patch\install.cmd on Windows)
```

- Custom client location: `bash dist-patch/install.sh --app "<path-to-Kimi-Code-app>"` or `node dist-patch/install.mjs --app "<path>"`.
- After install, reload the desktop client (`Cmd+R` on macOS, `Ctrl+R` on Windows). The installer backs up `index.html` (`index.html.bak-kcm`) and injects a single `<script>` tag into `desktop-dist/index.html`; `app.asar` is untouched.
- Uninstall: `bash dist-patch/install.sh --uninstall`.
- Client auto-updates replace `desktop-dist/` and remove the patch; re-run `bash dist-patch/install.sh` (and `Cmd+R` / `Ctrl+R`) to restore. Local stats and settings persist. Details: [`docs/DESKTOP-PATCH.md`](docs/DESKTOP-PATCH.md).

Built archive note for local verification (not tracked in Git): `npm run pack:patch` writes `kimi-code-monitor-desktop-v4.0.1.38.zip` at the repo root. If you package a local archive manually, extract `kimi-code-monitor-desktop-v4.0.1.38.zip` into a temporary folder and run `bash install.sh` from inside it.

Optional official plugin via official channel:

```bash
npm run install:official-plugin
```

### CLI HUD

```bash
git clone https://github.com/GuoC90/kimi-code-monitor-gc.git
cd kimi-code-monitor-gc
npm ci
npm run hud:install -- --width 120
```

Run `/reload-tui` in Kimi Code or restart the terminal. See [`docs/CLI-HUD.md`](docs/CLI-HUD.md).

## Data & Privacy

- Official 5h/month percentages come **only from official quota APIs** — never inferred from local token counts (avoids non-linear calibration drift).
- Local-only ledger (`wire.jsonl` `usage.record` facts); long-term stats store usage numbers and model names, not conversation text. No telemetry, no context injection.
- Handoff docs and `/compact` drafts are generated locally and never auto-sent. External API keys are used in memory only for balance calls and redacted from outputs.

## Upstream, Citations & Sources

### 1. Direct Upstream (Code Origin)

| Project | Author | Repository | License & Copyright | Relation |
|---|---|---|---|---|
| **Kimi Code Monitor** | 十叶 (`bfjnbvf`) | https://github.com/bfjnbvf/kimi-code-monitor | **MIT** — `Copyright (c) 2026 十叶` (retained verbatim in [`LICENSE`](LICENSE)) | Direct upstream of this fork (fork base `v3.5.2` via merge `b976657`, merged `v3.7.3` on 2026-11-22, then independently evolved to `4.0.1.38`) |

CLI HUD background-task snapshot recovery also traced upstream community feedback in [upstream Issue #16](https://github.com/bfjnbvf/kimi-code-monitor/issues/16).

### 2. Host Platform & Official Documentation

- **Official Kimi Code open-source repo**: [`MoonshotAI/kimi-code`](https://github.com/MoonshotAI/kimi-code) — its TUI [`status-line-command.ts`](https://github.com/MoonshotAI/kimi-code/blob/main/apps/kimi-code/src/tui/utils/status-line-command.ts) was used to verify the official status-line protocol, refresh cadence, and timeout rules for CLI HUD. **Protocol checked only; no Kimi host code was copied or modified.** Kimi code and trademarks belong to Moonshot AI.
- **Official docs**: membership/quota (`https://www.kimi.com/code/docs/en/kimi-code/membership.html`), plugins (`https://www.kimi.com/code/docs/en/kimi-code-cli/customization/plugins.html`), hooks (`https://www.kimi.com/code/docs/en/kimi-code-cli/customization/hooks.html`), slash commands (`https://www.kimi.com/code/docs/en/kimi-code-cli/reference/slash-commands.html`), sessions (`https://www.kimi.com/code/docs/en/kimi-code-cli/guides/sessions.html`).
- **Kimi open platform**: context caching (`https://platform.kimi.ai/docs/guide/context-caching`) and pricing (`https://platform.kimi.ai/docs/pricing/chat`); **DeepSeek platform**: `https://api.deepseek.com`.

### 3. Third-Party Open-Source Packages (Actual Dependencies / Bundled)

| Package | Version (locked in lockfiles) | License | Source | Role |
|---|---|---|---|---|
| `buffer` | 6.0.3 | MIT | https://github.com/feross/buffer | `Buffer` polyfill for `preview` build (runtime) |
| `docxodus` | 17.2.0 | MIT | https://github.com/JSv4/Docxodus | DOCX parsing, rendering, and comparison in `preview` (runtime) |
| `word-extractor` | 1.0.4 | MIT | https://github.com/morungos/node-word-extractor | Legacy `.doc` text extraction in `preview` (runtime) |
| `xlsx` (SheetJS CE) | 0.20.3 | Apache-2.0 | https://sheetjs.com/ (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`) | Excel parsing in `preview` (runtime) |
| Rive Web runtime (`@rive-app/canvas-lite` / `rive-wasm`, bundled `rive/rive.js` + `rive.wasm`) | bundled (file version tag 2.39.1) | MIT | https://github.com/rive-app/rive-wasm | Rive mascot animation renderer (bundled runtime) |
| `esbuild` | root ^0.28.2; `preview` ^0.25.0 | MIT | https://github.com/evanw/esbuild | Bundler (build-time only) |
| `typescript` | `preview` ^5.7.0 (locked 5.9.3) | Apache-2.0 | https://github.com/microsoft/TypeScript | `preview` TS compiler (build-time only) |
| `eslint` | ^10.8.1 | MIT | https://github.com/eslint/eslint | Linter (dev only) |
| `jsdom` | ^30.0.1 | MIT | https://github.com/jsdom/jsdom | DOM test harness (test only) |

Transitive dependencies follow their own licenses as recorded in `package-lock.json` and `components/preview/package-lock.json` (`saxes` ISC, `xmlchars` MIT, `yauzl`/`pend`/`buffer-crc32`/`base64-js` MIT, `ieee754` BSD-3-Clause, etc.). `components/search/` uses only the Python 3 standard library (`sqlite3` FTS5, `http.server`, etc.).

### 4. Design, Format & Research Citations (Ideas / Formats Only — No Code Copied)

**Quota, pace & UI conventions** (details in [`docs/DESIGN.md`](docs/DESIGN.md) and [`docs/KCM-SELF-PLUGIN-RESEARCH.md`](docs/KCM-SELF-PLUGIN-RESEARCH.md)):

- `ccusage` — MIT — https://github.com/ccusage/ccusage (formerly `ryoppippi/ccusage`): learned 5h billing blocks, strict cache creation/read separation, model/project breakdown. No dependency added, no CLI table code copied.
- `CodexBar` — MIT — https://github.com/steipete/CodexBar: learned "Plan around resets", burndown/even-use reference lines, pace projection, and adaptive refresh ideas.
- `tokscale` — core MIT, `packages/frontend` **AGPL-3.0** — https://github.com/junhoyeo/tokscale: metric/view ideas only. **Zero AGPL frontend code read/copied** and no Rust core adopted.
- `dsh-context` — Apache-2.0 — https://github.com/bowenliang123/dsh-context: critical reference for context-pressure framing; its DeepSeek cost-saving `200k/300k` thresholds were intentionally **not** carried over to Kimi subscriptions.
- `kimi-quota-statusline` — MIT — https://github.com/OrderG-X/kimi-quota-statusline: public precedent for official-plugin form and for reading official 5h/month percentages strictly from `/usages` rather than linear token estimation.
- `Alpaca233114514/claude-hud` — https://github.com/Alpaca233114514/claude-hud — compact layout reference for CLI HUD only; no implementation code copied (license per its own repo).

**Handoff, compaction & context engineering** (item-by-item take/not-take ledger in [`docs/KCM-SELF-PLUGIN-RESEARCH.md`](docs/KCM-SELF-PLUGIN-RESEARCH.md) and [`docs/DESIGN.md`](docs/DESIGN.md) §7):

- Matt Pocock `handoff` skill — MIT — https://github.com/mattpocock/skills/blob/main/skills/productivity/handoff/SKILL.md — adopted timestamp note, path-only reference to existing docs, redaction, suggested skills; did not adopt writing temp files.
- `shanemhamilton/handoff-prompt-skill` — MIT — https://github.com/shanemhamilton/handoff-prompt-skill — adopted confidence tiers, decisions-not-to-reask, guardrails, non-silent section rules.
- `ostikwhy-blip/claude-code-handoff-skill` — MIT — https://github.com/ostikwhy-blip/claude-code-handoff-skill — adopted "do-not-repeat failures" section and trimming priority.
- Block `goose` compaction prompt — Apache-2.0 — https://github.com/block/goose/blob/main/crates/oi-kit-context-management/src/prompts/compaction.md — adopted verbatim error/number/path quoting, chosen-vs-rejected options, confirmed-instruction-only next steps.
- OpenAI Codex compaction — code **Apache-2.0** — https://github.com/openai/codex (`compact.rs`, `compact_token_budget.rs`) and official docs (`https://developers.openai.com/api/docs/guides/compaction`) — factual basis on prefix-cache changes, repeated compaction drift, and budget windows.
- `ykdojo/claude-code-tips` `handoff` skill — **All Rights Reserved (non-open-source)** — https://github.com/ykdojo/claude-code-tips/blob/main/skills/handoff/SKILL.md — **concept only** ("separate successes from failures"); **no text copied**.
- Anthropic engineering posts — copyrighted articles, concepts cited only: *Effective Context Engineering for AI Agents* (https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents) and *Harness design for long-running application development* (https://www.anthropic.com/engineering/harness-design-long-running-apps) — context rot, just-in-time context, and context anxiety/reset model-generation caveats (why thresholds are configurable presets rather than hard-coded).
- Amp official posts — blog ideas only: *Handoff (No More Compaction)* (https://ampcode.com/news/handoff) and *Context Management* (https://ampcode.com/guides/context-management).
- Chroma *Context Rot* report (https://www.trychroma.com/research/context-rot) and *Anchored Structured Context Compaction* (https://agentic-patterns.com/patterns/anchored-structured-context-compaction/) — conceptual evidence on length degradation and compaction fidelity boundaries.

### 5. Assets, Format Specs & Character IP

- **Rive `.riv` mascots** (`rive/kimi_avatar_default-srYjF2HV.riv`, `rive/kimi_avatar_web-PnsTWI-X.riv`): inherited from upstream `bfjnbvf/kimi-code-monitor` (present in git history since `0dd3b0a`). Mascot / Kimi avatar IP belongs to the original rights holder (Moonshot AI).
- **Pet spritesheet format & frame timing**: aligned with OpenAI Codex (`openai/codex`, Apache-2.0, `codex-rs` pet model — see header comment in `src/pet/panel-avatar-sprite.js`): 8-column grid, 192×208 cells, 9-row v1 action table and per-frame durations (6× idle slowdown, base-loop fallback, `prefers-reduced-motion` static frame).
- **Third-party pet galleries** (opt-in user downloads): `awesome-codex-pet` (https://github.com/legeling/awesome-codex-pet), `codex-pets.net` (https://codex-pets.net), `petdex.dev` (https://petdex.dev). Our installer **only downloads `pet.json` and sprite images — it never executes remote install scripts**, and this repository **does not bundle** gallery `.webp` spritesheets.
- **User-imported characters** (e.g. Pikachu / Pokémon): copyrights and trademarks belong to their respective owners (e.g. Nintendo / Game Freak / The Pokémon Company); they are **not** licensed under this repo's MIT license.

## License

MIT License for this repository's code — see [`LICENSE`](LICENSE), which **permanently retains upstream `Copyright (c) 2026 十叶`**. Third-party dependencies keep their own licenses (MIT / Apache-2.0 / ISC / BSD-3-Clause). Third-party article text, trademarks, and character artwork are **not** covered by this repository's MIT license and remain the property of their respective rights holders.

## More Docs

- [Desktop patch install/uninstall](docs/DESKTOP-PATCH.md)
- [Component spec](docs/COMPONENTS.md)
- [CLI HUD](docs/CLI-HUD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Design & research ledger](docs/DESIGN.md)
- [Changelog](CHANGELOG.md)
