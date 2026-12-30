# Third-Party Notices

`dsh-memory-kit` is licensed under the MIT License (see `LICENSE`). The complete
memory system it delivers also includes the third-party software below. Nothing
here changes the license of those projects, and nothing here claims them as
original `dsh-memory-kit` code.

## Bundled dependencies (installed by npm)

### mysql2

- Version: 3.x (`^3.24.6`; resolved to 3.27.0 in `package-lock.json` at release time)
- License: MIT
- Author: Andrey Sidorov and contributors
- Repository: <https://github.com/sidorares/node-mysql2>
- Why: optional MariaDB / MySQL driver. It is loaded lazily and only when the
  MariaDB adapter is used. SQLite mode only uses Node's built-in `node:sqlite`.

```text
Copyright (c) 2016 Andrey Sidorov (sidorares@yandex.ru) and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

`mysql2` brings its own small transitive dependencies (for example
`aws-ssl-profiles`, `generate-function`, `iconv-lite`, `long`, `lru.min`,
`named-placeholders`, `safer-buffer`, `sql-escaper`). They are installed by npm
from the registry under their respective licenses and are not copied into this
repository.

## Required companion plugin (installed with dsh-memory-kit)

### dsh-ledger-memory

- Version: based on **1.7.0**, shipped as a **modified vendored copy** under
  `vendor/dsh-ledger-memory` (`dependencies.dsh-ledger-memory` =
  `file:./vendor/dsh-ledger-memory`, bundled into the package)
- License: MIT
- Author / copyright holder: 陈黛华 (`https://github.com/18477514055`)
- Repository: <https://github.com/18477514055/dsh-ledger-memory>
- npm: <https://www.npmjs.com/package/dsh-ledger-memory>
- What it is: the file-based project ledger runtime (active ledger injection,
  `ledger_*` tools, decisions / goals / lessons cards, append-only logs,
  compaction capsules, handoff, and the ledger board). It is the part of the
  memory system that keeps "where we are and what is next", so a new session
  continues the old one without drifting.
- Relationship: `dsh-memory-kit` depends on a **modified copy of the upstream
  package** (`vendor/dsh-ledger-memory`) and activates it from
  `cordis.patch.yml` (`id: dsh-ledger-memory`, `name: dsh-ledger-memory`).
  A single install of `dsh-memory-kit` therefore brings up both the MariaDB
  memory library and the ledger runtime. The upstream project keeps its own
  copyright, license, repository and release cadence; the original author
  has not reviewed or endorsed these modifications.
- **Modifications (2026-12-30, by dsh-memory-kit contributors)**, also
  documented in `vendor/dsh-ledger-memory/MODIFICATIONS.md`:
  1. `lib/settings-http.js` `authorizeRequest()` now supports the DSH 0.4
     host `connection.admit()` interface (returning `{ peer }` or
     `{ rejection }`) while keeping the legacy `requestRejection()` path;
     the `admit` branch is adapted from upstream 1.10.0. This fixes the
     HTTP 503 shown by the ledger board / settings panel on DSH 0.4.0-rc.2.
     No authentication check was weakened; failures still default to reject.
  2. User-facing wording 「项目台账」 renamed to 「记忆台账」 in
     `lib/client.js`, `lib/part3.js`, `lib/part5.js`, `lib/part1-store.js`
     and `lib/part2.js`. Package name, `ledger_*` tool names, route paths,
     file formats and candidate file-name matching are unchanged.
  3. The standalone sidebar entry / `main` slot registration was removed from
     `lib/client.js` (`registerBoard`); the board component is exposed via
     `globalThis.__dshMemoryLedgerBoard` and rendered inside dsh-memory-kit's
     「记忆系统管理」 workbench as the 「记忆台账」 tab. Duplicate headings,
     developer-facing context text, the "进入编辑器" button and verbose help
     paragraphs were dropped; dsh-memory-kit injects a `.mk-wb .plb-board`
     override stylesheet to match its palette. The board's project select,
     search, category tabs, directory, editor, validation/preview/save/discard
     remain functional. Details: `vendor/dsh-ledger-memory/MODIFICATIONS.md`.
- Version note: 1.7.0 is the base version verified with this kit on
  DSH 0.4.0-rc.2 (Windows). Upstream 1.10.0 declares `engines.dsh`
  `>=0.1.2-alpha.2 <0.4.0-0`, which excludes DSH 0.4.0; this vendored copy
  has no `engines.dsh` restriction and carries the compatibility fix above.
  Re-check upstream before rebasing.
- License copy: the full MIT notice of `dsh-ledger-memory` is reproduced
  below and also kept verbatim in
  [`licenses/dsh-ledger-memory.LICENSE.txt`](licenses/dsh-ledger-memory.LICENSE.txt).
- The ledger **templates** in `templates/` (`AGENTS.md`,
  `templates/ledger/{LEDGER,DECISIONS,LESSONS}.md`) are original Markdown
  written for `dsh-memory-kit`; they are not upstream code.

```text
MIT License

Copyright (c) 2026 陈黛华

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Platform

- DeepSeek Harness (DSH) is the host application. This package is a bundle for
  DSH and does not include DSH itself.
- Node.js built-ins (`node:sqlite`, `node:http`, `node:crypto`, `fetch`, etc.)
  are used without bundling any additional native SQLite library.
