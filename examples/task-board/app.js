/* SIC task board — read-only, no wallet, no backend.
 *
 * Reads nextTaskId() and getTask(id) from the SICEscrow contract on Base mainnet.
 * RPC endpoints are tried in order; a failure on one moves to the next, and the
 * requests are staggered so a public endpoint is not hammered.
 */
const CONTRACT = '0x6a156bb17046cb941b79ac7691b242163f98a472';
const CONTRACT_VERSION = '0.3';
const RPCS = [
  'https://mainnet.base.org',
  'https://base-rpc.publicnode.com',
  'https://base.llamarpc.com',
];
const CHAIN_ID = 8453;

// Only the two calls this page needs. Nothing writable, nothing that signs.
const ABI = [
  'function nextTaskId() view returns (uint256)',
  // Deployed v0.3 struct: 11 fields, no taskArbiter (that field arrives in v0.4).
  'function getTask(uint256 taskId) view returns (tuple(address poster, address worker, uint256 amount, uint64 deadline, uint64 postedAt, uint64 submittedAt, uint16 feeBpsSnapshot, uint8 status, bytes32 specHash, bytes32 resultHash, bytes32 disputeReasonHash))',
];

const STATUS = ['None', 'Open', 'Assigned', 'Submitted', 'Disputed', 'Accepted', 'Refunded', 'Resolved', 'Cancelled'];
const OPEN_STATUSES = new Set(['Open', 'Assigned', 'Submitted']);

const state = { tasks: [], filter: 'all', provider: null, rpcLabel: '' };

function el(id) { return document.getElementById(id); }

function showError(msg) {
  el('err').innerHTML = '<div class="err">' + msg + '</div>';
}

async function pickProvider() {
  for (const url of RPCS) {
    try {
      const provider = new ethers.JsonRpcProvider(url, CHAIN_ID, { staticNetwork: true });
      const net = await provider.getNetwork();
      if (Number(net.chainId) !== CHAIN_ID) throw new Error('wrong chain ' + net.chainId);
      state.provider = provider;
      state.rpcLabel = new URL(url).host;
      el('rpc').textContent = 'rpc: ' + state.rpcLabel;
      return provider;
    } catch (e) {
      // try the next endpoint; the last failure is surfaced by the caller
    }
  }
  throw new Error('no RPC endpoint responded (' + RPCS.length + ' tried)');
}

/** One retry with a short backoff: public RPCs rate-limit under bursts. */
async function call(fn, ...args) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fn(...args);
    } catch (e) {
      if (attempt === 1) throw e;
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

function relative(deadlineSec) {
  const diff = Number(deadlineSec) * 1000 - Date.now();
  const abs = Math.abs(diff);
  const units = [
    [86400000, 'd'], [3600000, 'h'], [60000, 'm'],
  ];
  for (const [ms, label] of units) {
    if (abs >= ms) {
      const n = Math.round(abs / ms);
      return diff >= 0 ? 'in ' + n + label : n + label + ' ago';
    }
  }
  return diff >= 0 ? 'in <1m' : '<1m ago';
}

function utc(sec) {
  if (!sec || Number(sec) === 0) return '—';
  return new Date(Number(sec) * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function short(hex) { return hex && hex !== '0x' + '0'.repeat(64) ? hex.slice(0, 10) + '…' : '—'; }

function render() {
  const list = el('list');
  const shown = state.tasks.filter((t) => {
    if (state.filter === 'all') return true;
    if (state.filter === 'open') return OPEN_STATUSES.has(t.statusName);
    return t.statusName === state.filter;
  });

  if (shown.length === 0) {
    list.className = 'muted';
    list.textContent = 'No tasks match this filter.';
    return;
  }
  list.className = '';
  list.innerHTML = shown.map((t) => {
    const open = OPEN_STATUSES.has(t.statusName);
    return '<div class="task' + (open ? ' open' : '') + '">' +
      '<div class="row"><span class="id">Task #' + t.id + '</span>' +
      '<span class="status">' + t.statusName + '</span></div>' +
      '<div class="meta">' +
        '<span>amount: <b>' + t.amountUsdc + ' USDC</b></span>' +
        '<span>deadline: ' + utc(t.deadline) + ' <span class="muted">(' + relative(t.deadline) + ')</span></span>' +
        '<span>poster: <a href="https://basescan.org/address/' + t.poster + '" target="_blank" rel="noreferrer">' + t.poster.slice(0, 10) + '…</a></span>' +
        '<span>worker: ' + (t.worker && t.worker !== '0x0000000000000000000000000000000000000000'
            ? '<a href="https://basescan.org/address/' + t.worker + '" target="_blank" rel="noreferrer">' + t.worker.slice(0, 10) + '…</a>'
            : '—') + '</span>' +
        '<span>specHash: <span class="mono">' + short(t.specHash) + '</span></span>' +
        '<span><a href="https://basescan.org/address/' + CONTRACT + '#readContract" target="_blank" rel="noreferrer">BaseScan ↗</a></span>' +
      '</div></div>';
  }).join('');
}

function renderFilters() {
  const filters = ['all', 'open', 'Open', 'Assigned', 'Submitted', 'Accepted', 'Cancelled'];
  el('filters').innerHTML = filters.map((f) =>
    '<button data-f="' + f + '" aria-pressed="' + (state.filter === f) + '">' +
    (f === 'all' ? 'All' : f === 'open' ? 'Open (all)' : f) + '</button>').join('');
  el('filters').querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => { state.filter = b.dataset.f; renderFilters(); render(); });
  });
}

async function boot() {
  el('addr').textContent = CONTRACT;
  el('scan').href = 'https://basescan.org/address/' + CONTRACT;
  el('ver').textContent = CONTRACT_VERSION;
  renderFilters();

  try {
    const provider = await pickProvider();
    const contract = new ethers.Contract(CONTRACT, ABI, provider);

    const next = Number(await call(() => contract.nextTaskId()));
    const ids = [];
    for (let i = 1; i < next; i += 1) ids.push(i);

    // Staggered, not a burst: four small calls with a gap between them.
    const tasks = [];
    for (const id of ids) {
      const t = await call(() => contract.getTask(id));
      const statusName = STATUS[Number(t.status)] ?? 'Unknown';
      tasks.push({
        id,
        statusName,
        amountUsdc: (Number(t.amount) / 1e6).toFixed(2),
        deadline: t.deadline,
        poster: t.poster,
        worker: t.worker,
        specHash: t.specHash,
      });
      await new Promise((r) => setTimeout(r, 120));
    }
    state.tasks = tasks;
    render();
  } catch (e) {
    showError('Could not read the contract: ' + (e && e.message ? e.message : e) +
      '<br><span class="muted">Public RPCs rate-limit. Reload in a moment, or pass ?rpc=https://your-endpoint in the URL.</span>');
    el('list').textContent = '';
  }
}

// Optional RPC override: ?rpc=https://…
const override = new URLSearchParams(location.search).get('rpc');
if (override) RPCS.unshift(override);

boot();
