# The page language is English (#49)

`frontend/index.html` said Korean, so a screen reader read the English screens with a Korean voice. It now says `en`, like `offline.html` and the web app manifest.

Test: `e2e/overview.spec.ts` checks the language of the page.
