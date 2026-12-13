// node test.js — reads the live contract without a browser.
// Fails loudly if the contract is unreachable or returns an unexpected shape.
const https = require('https');
const ADDR = '0x6a156bb17046cb941b79ac7691b242163f98a472';
function rpc(method, params) {
  return new Promise((res, rej) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    const req = https.request({ hostname: 'mainnet.base.org', path: '/', method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, timeout: 20000 },
      (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(JSON.parse(d))); });
    req.on('error', rej); req.on('timeout', () => { req.destroy(); rej(new Error('timeout')); });
    req.write(body); req.end();
  });
}
(async () => {
  const next = await rpc('eth_call', [{ to: ADDR, data: '0xfdc3d8d7' }, 'latest']);
  if (!next.result) throw new Error('nextTaskId failed: ' + JSON.stringify(next.error || next));
  const n = parseInt(next.result, 16);
  console.log('nextTaskId =', n);
  if (n < 2) throw new Error('expected tasks to exist');
  for (let i = 1; i < n; i += 1) {
    const data = '0x1d65e77e' + i.toString(16).padStart(64, '0');
    const t = await rpc('eth_call', [{ to: ADDR, data }, 'latest']);
    if (!t.result || t.result.length < 2 + 64 * 11) throw new Error('task ' + i + ' returned an unexpected shape');
    const words = t.result.slice(2).match(/.{64}/g);
    console.log('task', i, 'words =', words.length, 'status =', parseInt(words[7], 16));
  }
  console.log('OK');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });