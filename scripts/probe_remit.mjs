// A probe of Remit's mechanics against Uniswap's real Permit2 on GenLayer Chain, before the court exists: a throwaway
// Remit whose "court" is pchg, so verdicts can be written by hand. Nothing here is the deployment.
//   node scripts/probe_remit.mjs
import { Wallet, JsonRpcProvider, ContractFactory, Contract, Interface, parseEther, MaxUint256 } from 'ethers';
import fs from 'fs'; import os from 'os'; import path from 'path'; import url from 'url';
import { compile } from './compile.mjs';
import { PERMIT2, PERMIT2_ABI, sign, digest, freshNonce } from './permit.mjs';

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const provider = new JsonRpcProvider('https://rpc.testnet-chain.genlayer.com', 4221);
const KS = path.join(os.homedir(), '.genlayer', 'keystores');
const load = async (n, pw) => (await Wallet.fromEncryptedJson(fs.readFileSync(path.join(KS, n + '.json'), 'utf8'), pw)).connect(provider);
const court = await load('pchg', process.env.PCHG || 'roster-test-chg-2026');
const payer = await load('padv', process.env.PADV || 'placard-test-adv-2026');
const payee = (await load('ppub', process.env.PPUB || 'placard-test-pub-2026')).address;
const log = [];
const say = (l) => { console.log(l); log.push(l); fs.writeFileSync(path.join(ROOT, 'results', 'probe_remit.json'), JSON.stringify(log, null, 1)); };
const check = (label, ok, detail = '') => say(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' | ' + detail : ''}`);
async function deploy(name, signer) {
  const c = await compile(name);
  const d = await new ContractFactory(c.abi, c.bytecode, signer).deploy();
  await d.waitForDeployment();
  return new Contract(await d.getAddress(), c.abi, signer);
}
async function revertOf(fn, iface) {
  try { await fn(); return ''; } catch (e) {
    const data = e?.data || e?.info?.error?.data || e?.error?.data;
    try { const p = iface.parseError(data); if (p) return p.name; } catch {}
    return 'reverted: ' + String(e?.shortMessage || e?.message).slice(0, 100);
  }
}

const remit = await deploy('Remit', court);
await (await remit.setCourt(court.address)).wait();
const usd = (await deploy('TestUSD', court)).connect(payer);
say(`Remit ${remit.target} (court = pchg for this probe), TestUSD ${usd.target}, Permit2 ${PERMIT2}`);
await (await usd.mint(parseEther('100'))).wait();
await (await usd.approve(PERMIT2, MaxUint256)).wait();
const now = (await provider.getBlock('latest')).timestamp;
const promise = (amount, condition, extra = {}) => ({ token: usd.target, amount: parseEther(String(amount)), nonce: freshNonce(), due: BigInt(now + 600), deadline: BigInt(now + 600 + 86400 + 600), payee, condition, source: 'https://example.com/release', ...extra });
const openIt = (p, sig, as = court) => remit.connect(as).open(p.token, p.amount, p.nonce, p.deadline, payer.address, p.payee, p.condition, p.source, p.due, sig);
const idOf = (rc) => remit.interface.parseLog(rc.logs.find((l) => l.address.toLowerCase() === remit.target.toLowerCase())).args.id;

// 1. the digest Remit computes is the one ethers signs for Permit2
const p1 = promise(10, 'The page shows version 1.0 released.');
check('Remit computes the same EIP-712 digest as the payer signs for Permit2',
  (await remit.digestOf(p1.token, p1.amount, p1.nonce, p1.deadline, await remit.witnessOf(p1.payee, p1.condition, p1.source, p1.due))) === digest(p1, remit.target));
const s1 = await sign(payer, p1, remit.target);
const id1 = idOf(await (await openIt(p1, s1)).wait());
check('a stranger opens the promise with the payer\'s signature', (await remit.caseCore(id1)).status === 1n);
check('the same promise cannot be opened twice', (await revertOf(() => openIt(p1, s1).then((x) => x.wait()), remit.interface)) === 'AlreadyOpen');
const before = await usd.balanceOf(payee);
await (await remit.settle(id1, 1, '0x' + '11'.repeat(32))).wait();
check('MET: Permit2 moves 10 tUSD straight from the payer to the payee, and the case is PAID',
  (await usd.balanceOf(payee)) - before === parseEther('10') && (await remit.caseCore(id1)).status === 2n);
check('a settled case cannot be settled again', (await revertOf(() => remit.settle(id1, 1, '0x' + '00'.repeat(32)).then((x) => x.wait()), remit.interface)) === 'NotOpen');

// 2. not met
const p2 = promise(20, 'The page shows version 2.0 released.');
const id2 = idOf(await (await openIt(p2, await sign(payer, p2, remit.target))).wait());
const b2 = await usd.balanceOf(payer);
await (await remit.settle(id2, 2, '0x' + '22'.repeat(32))).wait();
check('NOT_MET: nothing moves, the case is closed', (await usd.balanceOf(payer)) === b2 && (await remit.caseCore(id2)).status === 3n);

// 3. the payer walks away after the case is open
const p3 = promise(5, 'The page shows version 3.0 released.');
const id3 = idOf(await (await openIt(p3, await sign(payer, p3, remit.target))).wait());
const permit2 = new Contract(PERMIT2, PERMIT2_ABI, payer);
await (await permit2.invalidateUnorderedNonces(p3.nonce >> 8n, 1n << (p3.nonce & 0xffn))).wait();
await (await remit.settle(id3, 1, '0x' + '33'.repeat(32))).wait();
check('a payer who revokes the nonce after opening is recorded DEFAULTED, in the open', (await remit.caseCore(id3)).status === 4n);

// 4. refusals at opening
const p4 = promise(7, 'The page shows version 4.0 released.');
const s4 = await sign(payer, p4, remit.target);
check('a promise with its condition changed after signing is refused', (await revertOf(() => openIt({ ...p4, condition: 'Anything.' }, s4).then((x) => x.wait()), remit.interface)) === 'BadSignature');
check('a promise with another payee is refused', (await revertOf(() => openIt({ ...p4, payee: court.address }, s4).then((x) => x.wait()), remit.interface)) === 'BadSignature');
check('a promise for more money than signed is refused', (await revertOf(() => openIt({ ...p4, amount: parseEther('70') }, s4).then((x) => x.wait()), remit.interface)) === 'BadSignature');
await (await permit2.invalidateUnorderedNonces(p4.nonce >> 8n, 1n << (p4.nonce & 0xffn))).wait();
check('a promise whose nonce the payer already revoked cannot be opened', (await revertOf(() => openIt(p4, s4).then((x) => x.wait()), remit.interface)) === 'NonceUsed');
const p5 = promise(1, 'x', { deadline: BigInt(now + 700) });
check('a permit that would expire before the court can settle is refused', (await revertOf(() => openIt(p5, '0x').then((x) => x.wait()), remit.interface)) === 'BadTiming');
check('only the court settles', (await revertOf(() => remit.connect(payer).settle(id2, 1, '0x' + '00'.repeat(32)).then((x) => x.wait()), remit.interface)) === 'NotCourt');
