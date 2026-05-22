# 2026-05-22 Elm Review Feature Request - Diagnostic With Multiple Locations

Look at the image in lsp-sample/explore/2026-05-22-elm-review-feature-request-diagnostic-with-multiple-locations.png

Adapt server\src\server.ts as to help us demo this:

+ When `validateTextDocument` is invoked for a file with name ending in *.elm", search the document text for the names "declAlfa", "declBeta", "declGamma", etc. The ranges we produce (primary or secondary) should be placed on these for our demo.
+ If the filename ends in DemoSameFile.elm, make it emit two diagnostics: The first one has only the primary range. The second diagnostic should have two more locations, in the same file ("declGamma", "declDelta")
+ If the filename ends in DemoOtherFile.elm, make it emit a diagnostic with additional locations in other files.

## How to also get squiggles on the secondary locations (same file)

Short answer: you can't, with `relatedInformation` alone.

In LSP a `Diagnostic` has exactly **one** `range` — that is the only range
VS Code renders a squiggle on. The `relatedInformation` entries are *not*
extra ranges of the same diagnostic; they are auxiliary links that the
editor surfaces in the Problems panel (and on hover of the primary range),
but they never draw a squiggle, even when they live in the same file.

This is by design and matches how compilers/linters such as `tsc` or
`rustc` model "see also" locations.

### The pattern: emit one diagnostic per range, cross-link with `relatedInformation`

To get squiggles on `declGamma` and `declDelta` as well, emit them as
*their own* diagnostics whose `relatedInformation` points back at the
primary `declBeta` site (and, optionally, at each other). Conceptually:

```
Diagnostic { range: declBeta,  relatedInformation: [declGamma, declDelta] }   // primary
Diagnostic { range: declGamma, relatedInformation: [declBeta]            }   // secondary
Diagnostic { range: declDelta, relatedInformation: [declBeta]            }   // secondary
```

Tips to keep the UX clean:

+ Give the secondary diagnostics a softer severity (e.g. `Information` or
  `Hint`) so the editor uses a less alarming squiggle color than the
  primary `Warning`/`Error`.
+ Use the same `source` (and ideally the same `code`) on all of them, so
  a quick-fix / "disable rule" command can find every range of the issue.
+ Word the secondary messages so they make sense on their own
  ("part of the inconsistency reported on declBeta (line 10)") because
  the user may hover them in isolation.
+ If the client supports it, add a `code` plus `codeDescription` so the
  group is recognizably one logical problem.

### Other knobs worth knowing

+ **Tags.** `DiagnosticTag.Unnecessary` renders as faded text and
  `DiagnosticTag.Deprecated` as a strikethrough. These apply to the
  diagnostic's primary range only, but they can be useful on secondary
  diagnostics to visually distinguish them from the primary.
+ **Decoration API (client-side only).** If you control the extension
  (not just an LSP), you can additionally call
  `window.createTextEditorDecorationType({...})` and `setDecorations`
  to draw arbitrary underlines on the secondary ranges. This is what
  some extensions do to highlight "all references to the offending
  symbol" without polluting the Problems panel.
+ **Cross-file squiggles.** The same "one diagnostic per range" trick
  works across files — just publish diagnostics for each file URI. That
  is how to also squiggle `OtherFileA.elm` / `OtherFileB.elm` in the
  `DemoOtherFile.elm` scenario instead of only listing them as related
  information.

## Is there a user setting that turns related locations into squiggles?

No. VS Code does not expose a user setting that turns `relatedInformation`
entries into editor squiggles. The "primary range gets the squiggle,
related locations get a link in the Problems panel + on hover of the
primary range" behaviour is hard-coded in the editor's diagnostic
renderer.

The settings that *sound* like they might help only cover adjacent UI:

+ [`problems.decorations.enabled`](https://code.visualstudio.com/docs/getstarted/settings)
  — toggles the colored decorations in the File Explorer / overview ruler.
  Does **not** affect related-information rendering.
+ `editor.showUnused` / `editor.showDeprecated` — only affect diagnostics
  carrying [`DiagnosticTag.Unnecessary`](https://code.visualstudio.com/api/references/vscode-api#DiagnosticTag)
  / `Deprecated`, and still only on the diagnostic's own range.
+ `problems.visibility`, `problems.showCurrentInStatus`,
  `editor.gotoLocation.*` — UI/navigation only, no squiggle effect.

### Upstream discussions

This has been asked for and declined / folded into other work several times:

+ [microsoft/vscode#171403 — *Add option to visualise related locations in
  the editor*](https://github.com/microsoft/vscode/issues/171403). Closed
  in January 2023 as *not planned*; the team's position is that servers
  should emit additional diagnostics for ranges they want squiggled.
+ [microsoft/vscode#10271 — *Add support for children in Diagnostic object
  for complex errors*](https://github.com/microsoft/vscode/issues/10271).
  The original "nested / multi-range diagnostic" request from 2016,
  closed in March 2018 by shipping `relatedInformation` — explicitly as
  *links*, not as additional ranges to decorate.

Related background reading:

+ [LSP spec — `Diagnostic` and `DiagnosticRelatedInformation`](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#diagnostic)
+ [VS Code API — `Diagnostic`](https://code.visualstudio.com/api/references/vscode-api#Diagnostic)
  and [`DiagnosticRelatedInformation`](https://code.visualstudio.com/api/references/vscode-api#DiagnosticRelatedInformation)

### Practical takeaway

Today the only ways to get squiggles on the secondary locations are:

1. **Server-side:** emit one diagnostic per range and cross-link them via
   `relatedInformation` (the pattern from the previous section). This is
   what `tsc`, `eslint`, `rust-analyzer` etc. do.
2. **Client-side:** ship a small companion VS Code extension that listens
   to the published diagnostics (or to its own LSP notifications) and
   draws underlines on the related ranges with
   [`window.createTextEditorDecorationType`](https://code.visualstudio.com/api/references/vscode-api#window.createTextEditorDecorationType)
   + [`TextEditor.setDecorations`](https://code.visualstudio.com/api/references/vscode-api#TextEditor.setDecorations).

There is no built-in toggle that flips it on.
