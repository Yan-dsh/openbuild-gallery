# SIC task board

A read-only page that lists SIC tasks straight from the escrow contract on Base
mainnet. No wallet, no keys, no backend, no tracking.

- **Contract:** `0x6a156bb17046cb941b79ac7691b242163f98a472`
- **Version:** read from the contract at load time (`VERSION()` reports `SICEscrow-0.3.0`)
- **Live preview:** https://yan-dsh.github.io/openbuild-gallery/ (GitHub Pages, this folder
  served from a branch root of a separate gallery repo, no build). That copy predates the
  commit that adds the `nominal` column (`8bed6ce`), so it shows the board without it —
  run the folder locally for what this branch renders.

## Run — three steps

```bash
cd examples/task-board
npx serve . -l 3077     # or, with no download: python3 -m http.server 3077
# open http://127.0.0.1:3077
```

Nothing to install in this folder and nothing to build. `npx serve` fetches itself
into the npx cache on first use; on macOS/Linux `python3 -m http.server 3077` needs
no download at all. Any static server will do. The page needs internet access for
two things: the ethers UMD bundle (jsDelivr) and a public Base RPC.

Read the contract from a terminal instead, without a browser:

```bash
node test.js
```

Both steps were re-run on 2026-12-14 (Windows, Chrome 158.0.8127.109 headless):
served with `npx serve . -l 3077`, the page rendered 4 cards, 10 filter chips and the
header `logs: 65,900,534→66,500,533 · 12 windows of 50,000 · 0 failed · via
base-rpc.publicnode.com · skipped: 1 endpoint(s)`, with no error banner; `node
test.js` printed the block under **Test**.

## Deploy — three steps

1. Put this folder at the root of a branch you can publish (or copy it out of the
   repo) — the files are already static.
2. GitHub → Settings → Pages → **Deploy from a branch**, folder `/ (root)`.
3. Open the Pages URL. Done; there is no build step and no secrets to configure.

GitHub Pages' branch mode can only publish `/` or `/docs`, so it cannot point at
`examples/task-board/` inside the repo. Two ways to publish this subfolder:

- serve its contents at a branch root — that is exactly how the live preview
  above is deployed; or
- keep it in place and use `actions/upload-pages-artifact` with
  `path: examples/task-board`. That workflow is not part of this PR, to keep the
  change inside one folder.

## What it shows

Per task, **two different amounts side by side**, because they answer two
different questions:

| column | source | what it means |
|---|---|---|
| **nominal (posted)** | the task's `TaskPosted` event, found with `eth_getLogs` | the amount the task was created with |
| **settleable now** | `getTask().amount` | the USDC still locked for that task right now |

Plus status badge, deadline in UTC with a relative form, poster, worker,
`specHash` and BaseScan links. Open / assigned / submitted tasks get a green left
border; the filter bar has every status in the enum plus an "Open (all)" bucket,
each with a live count. The header shows the contract address, the version the
contract reports, which RPC answered the reads, how they were issued, which
endpoint served the log scan, **and exactly which blocks that scan covered**.

### Why the posted amount needs a log scan

`getTask(id).amount` is the USDC **still locked**, not the amount that was posted:
v0.3 zeroes it when a task settles, so all four mainnet tasks read `0.00` today
although they were posted with 1, 5, 5 and 5 USDC. The posted amount survives
only in the `TaskPosted` event.

The event, read out of this repo rather than guessed:

```solidity
// src/SICEscrow.sol — the deployed contract (VERSION() == SICEscrow-0.3.0)
event TaskPosted(
    uint256 indexed taskId,
    address indexed poster,
    uint256 amount,
    uint64 deadline,
    bytes32 specHash,
    uint16 feeBpsSnapshot
);

// contracts/SICEscrowV04.sol — v0.4 draft: the same six fields, then
// address taskArbiter, bool bounty
```

so the signature that matches mainnet is
`TaskPosted(uint256,address,uint256,uint64,bytes32,uint16)`, topic0
`0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96`, and the
payload decodes from two indexed topics (`taskId`, `poster`) plus four data words
(`amount`, `deadline`, `specHash`, `feeBps`). A v0.4 ABI against this address would
hash to a different topic0 and find nothing — that is why the decoder is pinned
to v0.3, same as the `getTask` struct.

Every recovered amount is cross-checked against `getTask()`: if the log's poster or
deadline disagrees with the live struct, the cell gets a `!` marker saying the
number is suspect instead of quietly trusting it.

### The scan: deployment block, 50,000-block windows, honest coverage

Free Base RPCs cap `eth_getLogs` by block range, and the caps differ:

- `mainnet.base.org` refuses the method outright on its free tier
  (`-32011 request limit reached`, or an HTTP 429);
- `base-rpc.publicnode.com` answers `exceed maximum block range: 50000` above
  50,000 blocks;
- `base.blastapi.io` caps at 10 blocks, `base.drpc.org` at 100, `base.meowrpc.com`
  will not serve the method at all (all measured, see `evidence/log-scan.txt`).

So the board:

1. starts at the **deployment block** `65,900,534`, a constant in `nominal.js`.
   It was found by bisecting `eth_getCode` against publicnode (22 calls): code is
   present at `65,900,534` and absent at `65,900,533`. A constant beats 22 calls on
   every page load.
2. walks from there to the head block in **50,000-block windows**, 150 ms apart,
   filtering on taskId-less `TaskPosted` topic0 so one window returns all tasks
   posted in it.
3. **stops early** once every `taskId` in `1 … nextTaskId-1` has its log — there is
   nothing left to learn further down the chain, so a page load costs a dozen
   requests instead of the whole history.
4. prints the coverage it actually achieved: `logs: 65,900,534→66,500,533 · 12
   windows of 50,000 · 0 failed · via base-rpc.publicnode.com`.

A window that fails is recorded, not papered over. If a task's log is missing,
the cell reads `unavailable` and the tooltip says which blocks were scanned, how
many windows failed and why. **No amount is ever invented** — a guessed number on
this board would be worse than a missing one.

### Endpoints that will not serve logs

Before scanning, the page asks each endpoint for a 1,000-block slice with a
plain `fetch` (8 s timeout). An endpoint that refuses is skipped and named in the
header (`skipped: 1 endpoint(s) that will not serve logs`); the next one is tried.
The probe is `fetch` rather than the ethers provider on purpose: an endpoint that
answers 429 would otherwise be retried by the provider's own backoff before the
page could move on.

## How it reads the chain

- `VERSION()` and `nextTaskId()` once, then `getTask(id)` for `1 … nextTaskId-1`.
- **Batched, not one request per task.** All `getTask` calls are queued in the same
  tick, so ethers sends them as a single JSON-RPC batch — one HTTP request for the
  whole board. The header prints `read: batch (1 request)` when that happens.
  If an endpoint refuses array payloads, the page falls back to single calls
  **spaced 120 ms apart**, so a public endpoint is never hit with a burst.
- **Endpoint fallback:** `mainnet.base.org` → `base-rpc.publicnode.com` →
  `base.llamarpc.com`. Each endpoint is asked for its chain id before use; a
  wrong or unreadable chain is treated as a failed endpoint and the next one is
  tried.
- **Retry:** every call gets one retry after 400 ms before the failure counts, so
  a single 429 does not end the read.
- **Failure is loud:** when no endpoint answers, the page shows the reason plus a
  Retry button instead of an empty list. On success with zero tasks it says
  `No tasks yet (nextTaskId = 1)` — an empty board and a broken board do not look
  the same.
- **Override:** `?rpc=https://your-endpoint` is tried first, for reads and for the
  log probe.

## Test

```text
$ node test.js
version    = SICEscrow-0.3.0
nextTaskId = 5
head       = 69,981,841 (mainnet.base.org)
deploy     = 65,900,534 (first block with code, bisected; see nominal.js)
log source = base-rpc.publicnode.com | window 50,000 blocks
skipped    = mainnet.base.org: {"code":-32011,"message":"request limit reached"}
scanned    = 65,900,534 -> 66,500,533 | 12 windows, 0 failed, 10.4s total
stopped    = found TaskPosted for every task; stopped before scanning the rest of the history
unscanned  = 66,500,534 -> 69,981,841 (3,481,308 blocks, nothing left to find in them)
task 1 (Accepted)    nominal = 1.00 USDC    | settleable now = 0.00 USDC    | log block 65,900,690 | tx 0xa240af38…481e
task 2 (Accepted)    nominal = 5.00 USDC    | settleable now = 0.00 USDC    | log block 66,472,371 | tx 0x8ea6660e…6bb5
task 3 (Accepted)    nominal = 5.00 USDC    | settleable now = 0.00 USDC    | log block 66,472,377 | tx 0xf2904ece…3122
task 4 (Accepted)    nominal = 5.00 USDC    | settleable now = 0.00 USDC    | log block 66,472,498 | tx 0x661c1515…868f
OK
```

`test.js` is a read-only Node script with no dependencies. It calls `VERSION()`,
`nextTaskId()` and `getTask(1..4)`, runs the same log scan the page runs (same
`nominal.js`, same `DEPLOY_BLOCK`, same windows), and exits non-zero printing
`FAIL` if the contract has no code, the version drifts off `SICEscrow-0.3`, a task
does not decode to the 11-word v0.3 struct, a posted amount cannot be recovered,
or a window of the scan failed. The captured run is `evidence/log-scan.txt`
(2026-12-14). `head`, the `unscanned` span and the elapsed time move between runs;
`version`, `nextTaskId`, the deploy block, the four task rows and their log blocks
do not.

## Browser evidence

`evidence/` holds real captures from the local copy in Chrome 158 (headless,
driven by playwright-core over CDP, out through an HTTP proxy) on 2026-12-14:

- `task-board-nominal-desktop.png` (1280×900 @2x) and
  `task-board-nominal-390px.png` (390×844 @2x) — 4 cards, `nominal` 1.00 / 5.00 /
  5.00 / 5.00 USDC against `settleable now` 0.00, header coverage
  `65,900,534→66,500,533 · 12 windows of 50,000 · 0 failed · via
  base-rpc.publicnode.com · skipped: 1 endpoint(s)`, 10 filter chips, whole board
  painted in 7.1 s.
- `browser-nominal-check.json` — the same run, machine-readable: every card's two
  columns, both tooltips, console errors (1: the 429 from the probe against
  `mainnet.base.org`, which is the expected skip) and **0 uncaught page errors**.
- `task-board-unavailable.png` + `browser-unavailable-check.json` — reads work but
  every log endpoint is blocked at the network layer: the page says
  `no endpoint would serve eth_getLogs`, and all four `nominal` cells read
  `unavailable` with the per-endpoint reason in the tooltip. This is the fallback
  this PR is about, exercised on purpose.
- `fallback-check.txt` — the first endpoint is pointed at a dead address with
  `?rpc=`: the page rotates to the next endpoint, renders all 4 cards in 2.5 s and
  finishes the log scan with no user action.
- `offline-check.txt` — all three RPC hosts fail: after 0.9 s the page shows
  `no RPC endpoint answered (3 tried)` naming each endpoint's error, plus a Retry
  button, and 0 uncaught page errors.
- `log-scan.txt` — the `node test.js` run behind the numbers above.

## The struct trap worth knowing

The deployed v0.3 `Task` has **11 fields and no `taskArbiter`** — that field arrives
in v0.4. An ABI copied from `SICEscrowV04.sol` decodes the live struct to
garbage, silently shifting every field after `submittedAt`. This cost one
debugging round, so `test.js` asserts the word count (11) and fails if it changes:
a v0.4 deployment should fail the test rather than render wrong values.

The same trap applies to the event: v0.4's `TaskPosted` has two extra fields, so
its topic0 differs. `nominal.js` pins the v0.3 signature and `evidence/log-scan.txt`
shows the four logs it matches; a v0.4 deployment should be re-read, not guessed.

## Limits

- Read-only by design: no claim, submit, accept, cancel — nothing signs.
- The log scan costs about **7 s and 13 requests** on a cold load (probe + 12
  windows). It is not cached; a reload scans again. Fine for four tasks and a
  handful of windows, not for a board that runs for years.
- The scanned span grows with the chain: a window covers about 27 hours of Base.
  A task posted a year ago would sit ~180 windows deep, and the early stop would
  never fire. That wants an indexer or `eth_getLogs` over an archive endpoint with
  a real key — deliberately out of scope for a no-backend example.
- `mainnet.base.org` cannot serve logs, so the board always pays the probe plus one
  skip; the endpoint that did serve logs is printed in the header.
- Public RPCs rate-limit; the fallback chain and the retry keep the common case
  working, but the page is not built for high traffic.
- JSON-RPC has no "this task changed" event, so the page reads on load and does
  not poll in the background.
- Not verified: a single task whose log is genuinely missing while every window
  succeeded (the range has no gap today). The `unavailable` path was verified by
  blocking every log endpoint instead — same code path, different cause.

## License

MIT, see `LICENSE` in this folder.
