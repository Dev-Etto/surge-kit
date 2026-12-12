---
"surge-kit": minor
---

Add `staleIfError` and `onStale` to `@Cache`: an expired result is kept for `staleIfError` more milliseconds and returned when the call fails (including `RelayOpenError`), instead of the error.
