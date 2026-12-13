# SIC task board

A read-only page that lists SIC tasks straight from the escrow contract on Base
mainnet. No wallet, no keys, no backend.

**Contract:** `0x6a156bb17046cb941b79ac7691b242163f98a472` (SICEscrow v0.3, Base mainnet 8453)

## Run

```bash
python3 -m http.server 3077     # or any static server
# open http://127.0.0.1:3077
```

## Deploy

Push the folder to a repo and enable GitHub Pages for it (Settings → Pages →
deploy from branch, folder `/examples/task-board`). There is no build step.

## What it shows

Per task: id, status, amount in USDC, deadline (UTC + relative), poster, worker,
specHash, and a BaseScan link. Open / assigned / submitted tasks get a green left
border; everything else is grey. The filter bar narrows by status.

## How it reads the chain

- `nextTaskId()` then `getTask(id)` for `1 … nextTaskId-1`, via ethers (jsDelivr UMD).
- RPCs are tried in order — `mainnet.base.org`, then `base-rpc.publicnode.com`,
  then `base.llamarpc.com` — and the page shows which one answered.
- Chain id is checked before use; a wrong chain is treated as a failed endpoint.
- Each call gets one retry after 400 ms, and the per-task reads are staggered by
  120 ms, so a burst does not trip a public endpoint's rate limit.
- Override with `?rpc=https://your-endpoint`.

**v0.3 struct note:** the deployed Task has 11 fields and no `taskArbiter` (that
field appears in v0.4). An ABI copied from v0.4 decodes to garbage — this cost me
one debugging round, so it is written down here.

## Manual check (against live mainnet, 2026-12-13)

```
nextTaskId() -> 5        (tasks 1..4 exist)
task 1: Accepted, deadline 2026-12-04, poster 0xBFCa846b…
task 2: Accepted, deadline 2026-12-19
```

Verified in a real browser (Playwright + Chrome): 4 task cards render, 0 console
errors from the app, RPC label shows `mainnet.base.org`.

## Limits

Public RPCs rate-limit. The page degrades to an explicit message with the reason
rather than an empty list, and accepts a `?rpc=` override. Tasks are read one by
one (4 today); if the list grows past a few dozen this should switch to a
multicall batch.
