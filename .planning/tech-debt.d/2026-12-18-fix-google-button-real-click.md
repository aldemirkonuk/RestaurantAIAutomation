## Google-only accounts are not redirected to Google in Chrome — OPEN — 2026-12-18

`GoogleSignInButton`'s `open()` clicks Google's in-page button, which Google's
script deletes in Chrome and Edge once its frame loads. `Login.tsx` then shows
its refusal message instead. Pointer and keyboard sign-in go to Google's own
button (PR 3354), which is why it lies invisible over ours.
