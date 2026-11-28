// Independent check of everything this repository claims is on chain. No keys. Anyone can run it from a fresh clone:
//   node scripts/verify.mjs
// 1. Permit2 on GenLayer Chain against Ethereum's: every byte the same except its two chain values, which must be
//    chain id 4221 and the EIP-712 domain separator recomputed for chain 4221.
// 2. Remit and TestUSD: rebuilt from evm/ and compared with GenLayer Chain, Remit's immutable deployer checked.
// 3. The court: the source GenLayer Bradbury holds, compared with contracts/remit.py byte for byte.
// 4. Every transaction in results/proof.json, with its status on each chain.
import crypto from 'crypto'; import fs from 'fs'; import path from 'path'; import url from 'url';
import { JsonRpcProvider, AbiCoder, keccak256, id } from 'ethers';
import { compile } from './compile.mjs';
import { reader, EXPLORER } from './net.mjs';

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const dep = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployment.json'), 'utf8'));
const chain = new JsonRpcProvider('https://rpc.testnet-chain.genlayer.com', 4221);
const ethereum = new JsonRpcProvider('https://ethereum-rpc.publicnode.com', 1);
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const report = { checked_at: new Date().toISOString() };
let ok = true;

console.log('1. Permit2');
const g = (await chain.getCode(PERMIT2)).slice(2), e = (await ethereum.getCode(PERMIT2)).slice(2);
const diffs = [];
for (let i = 0; i < Math.max(g.length, e.length); i += 2) if (g.slice(i, i + 2) !== e.slice(i, i + 2)) diffs.push(i / 2);
const runs = [];
for (const d of diffs) { const r = runs[runs.length - 1]; if (r && d === r[1] + 1) r[1] = d; else runs.push([d, d]); }
const at = (a, b) => g.slice(a * 2, (b + 1) * 2);
const domain = (cid) => keccak256(AbiCoder.defaultAbiCoder().encode(['bytes32', 'bytes32', 'uint256', 'address'], [id('EIP712Domain(string name,uint256 chainId,address verifyingContract)'), id('Permit2'), cid, PERMIT2])).slice(2);
// The chain id immutable is stored as a 32-byte word whose low bytes differ (0x0001 on Ethereum, 0x107d here); the
// domain separator is a whole 32-byte word.
const chainIdRun = runs.find(([a, b]) => b - a < 4), domainRun = runs.find(([a, b]) => b - a === 31);
const permit2Ok = g.length === e.length && runs.length === 2 && chainIdRun && domainRun
  && parseInt(at(...chainIdRun), 16) === 4221 && at(...domainRun) === domain(4221);
report.permit2 = { address: PERMIT2, bytes: g.length / 2, differing_runs: runs, chain_id: chainIdRun ? parseInt(at(...chainIdRun), 16) : null, domain_separator_matches_4221: domainRun ? at(...domainRun) === domain(4221) : false, match: permit2Ok };
if (!permit2Ok) ok = false;
console.log(`${permit2Ok ? 'MATCH    ' : 'DIFFERENT'} Permit2 ${PERMIT2} ${g.length / 2} bytes, the same as Ethereum's except ${runs.map(([a, b]) => `bytes ${a}-${b}`).join(' and ')}: chain id ${report.permit2.chain_id}, domain separator for chain 4221 ${report.permit2.domain_separator_matches_4221 ? 'recomputed and equal' : 'NOT equal'}`);

console.log('\n2. our EVM contracts');
report.evm = {};
for (const [name, key] of [['Remit', 'remit'], ['TestUSD', 'testusd']]) {
  const c = await compile(name);
  const onChain = (await chain.getCode(dep[key].address)).toLowerCase();
  let local = c.runtime.toLowerCase().slice(2);
  const filled = [];
  for (const refs of Object.values(c.immutables)) for (const { start, length } of refs) {
    const value = onChain.slice(2 + start * 2, 2 + (start + length) * 2);
    local = local.slice(0, start * 2) + value + local.slice((start + length) * 2);
    filled.push('0x' + value.slice(-40));
  }
  const same = '0x' + local === onChain, immutablesRight = filled.every((v) => v === dep.deployer.toLowerCase());
  report.evm[name] = { address: dep[key].address, match: same, immutables: filled };
  if (!same || !immutablesRight) ok = false;
  console.log(`${same && immutablesRight ? 'MATCH    ' : 'DIFFERENT'} ${name.padEnd(8)} ${dep[key].address} ${(onChain.length - 2) / 2} bytes${filled.length ? `, immutable deployer ${filled[0]}` : ''}`);
}

console.log('\n3. the court on GenLayer Bradbury');
const gl = reader();
const local = fs.readFileSync(path.join(ROOT, 'contracts', 'remit.py'), 'utf8').replace(/\r\n/g, '\n');
const raw = await gl.getContractCode(dep.court.address);
const onBradbury = (typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8')).replace(/\r\n/g, '\n');
report.court = { address: dep.court.address, sha256: sha(local), match: onBradbury === local };
if (!report.court.match) ok = false;
console.log(`${report.court.match ? 'MATCH    ' : 'DIFFERENT'} remit.py ${dep.court.address} sha256 ${sha(local)}`);

const proofPath = path.join(ROOT, 'results', 'proof.json');
if (fs.existsSync(proofPath)) {
  const proof = JSON.parse(fs.readFileSync(proofPath, 'utf8'));
  console.log('\n4. the proof\'s transactions');
  let gfin = 0, gacc = 0, gother = 0, eok = 0, ebad = 0;
  for (const row of proof.genlayer || []) {
    const t = await gl.getTransaction({ hash: row.hash });
    if (t.statusName === 'FINALIZED') gfin++; else if (t.statusName === 'ACCEPTED') gacc++; else gother++;
    console.log(`  ${`${t.statusName} ${t.txExecutionResultName || ''}`.padEnd(38)} ${row.hash}  ${row.label}`);
  }
  for (const row of proof.evm || []) {
    const rc = await chain.getTransactionReceipt(row.hash);
    if (rc?.status === 1) eok++; else ebad++;
    console.log(`  ${(rc?.status === 1 ? 'GenLayer Chain: success' : 'GenLayer Chain: ' + (rc ? 'reverted' : 'not found')).padEnd(38)} ${row.hash}  ${row.label}`);
  }
  report.transactions = { bradbury: { finalized: gfin, accepted: gacc, other: gother }, chain: { success: eok, other: ebad } };
  console.log(`Bradbury: ${gfin} finalized, ${gacc} accepted and not yet final, ${gother} other. GenLayer Chain: ${eok} succeeded, ${ebad} not.`);
}
fs.writeFileSync(path.join(ROOT, 'results', 'verify.json'), JSON.stringify(report, null, 2));
console.log(`\n${ok ? 'everything matches' : 'SOMETHING DIFFERS'}; written to results/verify.json. Court: ${EXPLORER}/address/${dep.court.address}`);
process.exit(ok ? 0 : 1);
