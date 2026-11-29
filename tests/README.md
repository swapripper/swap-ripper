# Tests

Offline tests for `worker.js`. Every network call is mocked, so they run without keys or funds.

```
npm i @noble/post-quantum   # only needed for t24 (quantum receipts)
for f in tests/*.mjs; do node "$f" || echo "FAILED: $f"; done
```
