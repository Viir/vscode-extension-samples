# 2026-05-22 Elm Review Feature Request - Diagnostic With Multiple Locations

Look at the image in lsp-sample/explore/2026-05-22-elm-review-feature-request-diagnostic-with-multiple-locations.png

Adapt server\src\server.ts as to help us demo this:

+ When `validateTextDocument` is invoked for a file with name ending in *.elm", search the document text for the names "declAlfa", "declBeta", "declGamma", etc. The ranges we produce (primary or secondary) should be placed on these for our demo.
+ If the filename ends in DemoSameFile.elm, make it emit two diagnostics: The first one has only the primary range. The second diagnostic should have two more locations, in the same file ("declGamma", "declDelta")
+ If the filename ends in DemoOtherFile.elm, make it emit a diagnostic with additional locations in other files.
