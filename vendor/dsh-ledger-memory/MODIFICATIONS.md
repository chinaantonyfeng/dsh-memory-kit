# Modifications to dsh-ledger-memory 1.7.0

This directory is a **modified copy** of the third-party MIT package
`dsh-ledger-memory@1.7.0` by 陈黛华 (GitHub: `18477514055`,
<https://github.com/18477514055/dsh-ledger-memory>), shipped with
`dsh-memory-kit`. The upstream copyright and license are unchanged; the
original MIT notice is kept verbatim in [`LICENSE`](LICENSE) (also in
`licenses/dsh-ledger-memory.LICENSE.txt` of `dsh-memory-kit`).

Modifications by `dsh-memory-kit contributors`, 2026-12-30:

1. **`lib/settings-http.js` — `authorizeRequest()` compatibility with DSH 0.4.**
   DSH 0.4.0 replaced the host `connection` service method
   `requestRejection(request)` with `admit(request)` returning
   `{ peer }` or `{ rejection: 401 | 403 | 503 }`. The upstream 1.7.0 code
   only called `requestRejection` and therefore failed closed (HTTP 503) for
   the ledger settings panel and board routes on DSH 0.4.0. The function now
   accepts both interfaces: legacy `requestRejection` is used when present,
   otherwise `connection.admit()` is called and its verdict is handled.
   The `admit` branch follows the behavior of upstream 1.10.0's
   `authorizeRequest`. No authentication check was removed or weakened;
   failure still defaults to reject.
   In addition, `lib/index.js` now holds an injected
   `["connection", "connection.authentication"]` scope (as upstream 1.10.0
   does) and passes a view scope whose `get("connection")` returns that
   injected connection service to `installSettingsRoutes` /
   `installBoardRoutes`. Without that injection DSH 0.4 throws
   `cannot get property "connection:authentication" without inject` when
   `connection.admit()` is called.
2. **User-facing wording: 「项目台账」 → 「记忆台账」.**
   Renamed the user-facing Chinese label from "项目台账" (project ledger)
   to "记忆台账" (memory ledger) in:
   - `lib/client.js` (settings section label, board aria-label, board heading,
     sidebar menu entry)
   - `lib/part5.js` (slash-command help text and card headers)
   - `lib/part3.js` (prompt / card header wording)
   - `lib/part1-store.js` (default title written into newly created LEDGER.md)
   - `lib/part2.js` (note wording)

3. **Embedded UI instead of a standalone sidebar entry (2026-12-30).**
   `lib/client.js` `registerBoard(ctx)` no longer registers the standalone
   `sidebar.panellist` entry / `main` slot. Instead it exposes
   `globalThis.__dshMemoryLedgerBoard = { plugin, ok, panelId, embeddedIn:
   "memory-kit-workbench", LedgerBoard, LedgerIcon }` so the
   dsh-memory-kit 「记忆系统管理」 workbench can render the board inside its
   「记忆台账」 tab (`h(handle.LedgerBoard, { useSessions })`). The board
   component stays the upstream `LedgerBoard`; only entry registration changed.

4. **Compact board chrome for embedding (2026-12-30).**
   In `lib/client.js` `LedgerBoardView` the duplicate board title/icon row,
   the developer-facing context line (layout/revision details), the
   「进入编辑器」 button, the draft-retention help paragraph, the long
   structured-editor explanation and the verbose journal label were removed
   or shortened. The remaining controls (project select, locate/refresh,
   search, category tabs, directory, editor, validation/preview/save/discard)
   are functionally unchanged. dsh-memory-kit also injects an override
   stylesheet scoped to `.mk-wb .plb-board` so the embedded board uses the
   same dark slate / warm-orange / mint palette as the rest of the workbench.

5. **Hide categories that were never registered for the project (2026-12-30).**
   In `lib/client.js` `LedgerBoardView` a row marked `unavailable` only because
   the category is not registered in the project manifest (e.g. 「流水」 /
   「根本原则」 on projects that never enabled them) is no longer shown as a red
   「读取失败」 error. Such tabs are hidden and the error banner / search error
   list only report genuine read failures. Real failures still surface.

Not modified: package name (`dsh-ledger-memory`), tool names (`ledger_*`),
HTTP route paths, ledger directory/file formats, candidate file-name
matching (for example `项目台账.md` is still recognized as a ledger file),
IDs, and all other upstream files.

These modifications were made to keep the bundled ledger runtime working on
DeepSeek Harness 0.4.0-rc.2 and to align its user-facing name with the
dsh-memory-kit vocabulary ("memory ledger"). If you redistribute this copy,
keep this file, the upstream `LICENSE`, and the dsh-memory-kit
`THIRD_PARTY_NOTICES.md` notice.
