// Deploy Remit: TestUSD and Remit on GenLayer Chain, the court on GenLayer Bradbury, then wire Remit to the court's
// own address, once. Resumable: each step is recorded in deployment.json.
//   node scripts/deploy.mjs
import { Wallet, JsonRpcProvider, ContractFactory, Contract } from 'ethers';
import fs from 'fs'; import os from 'os'; import path from 'path'; import url from 'url';
import { compile } from './compile.mjs';
import { client, fees, EXPLORER } from './net.mjs';

const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'deployment.json');
const dep = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { network: 'genlayer testnet bradbury phase 3', chain_id: 4221 };
const save = () => fs.writeFileSync(OUT, JSON.stringify(dep, null, 2));
const w = await Wallet.fromEncryptedJson(fs.readFileSync(path.join(os.homedir(), '.genlayer', 'keystores', 'pchg.json'), 'utf8'), process.env.PCHG || 'roster-test-chg-2026');
const evm = w.connect(new JsonRpcProvider('https://rpc.testnet-chain.genlayer.com', 4221));
dep.deployer = w.address;

async function evmDeploy(name) {
  if (dep[name.toLowerCase()]?.address) return dep[name.toLowerCase()].address;
  const c = await compile(name);
  const d = await new ContractFactory(c.abi, c.bytecode, evm).deploy();
  await d.waitForDeployment();
  dep[name.toLowerCase()] = { address: await d.getAddress(), tx: d.deploymentTransaction().hash };
  save();
  console.log(name, dep[name.toLowerCase()].address);
  return dep[name.toLowerCase()].address;
}

const usd = await evmDeploy('TestUSD');
const guard = await evmDeploy('Remit');

if (!dep.court?.address) {
  const gl = client(w.privateKey);
  const code = fs.readFileSync(path.join(ROOT, 'contracts', 'remit.py'), 'utf8');
  const hash = await gl.deployContract({ code, args: [guard], fees: await fees(gl) });
  console.log('court deploy tx', hash);
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 10000));
    const tx = await gl.getTransaction({ hash });
    if (['ACCEPTED', 'FINALIZED'].includes(tx.statusName)) {
      if (tx.txExecutionResultName !== 'FINISHED_WITH_RETURN') { console.error('court deploy failed', tx.txExecutionResultName); process.exit(1); }
      dep.court = { address: tx.txDataDecoded?.contractAddress || tx.recipient, tx: hash, deployed_at: new Date().toISOString() };
      save();
      console.log('court', dep.court.address);
      break;
    }
  }
  if (!dep.court?.address) { console.error('court deploy did not finish'); process.exit(1); }
}

if (!dep.wired) {
  const g = new Contract(guard, (await compile('Remit')).abi, evm);
  if ((await g.court()) === '0x0000000000000000000000000000000000000000') await (await g.setCourt(dep.court.address)).wait();
  dep.wired = (await g.court()).toLowerCase() === dep.court.address.toLowerCase();
  save();
  console.log('Remit.court =', await g.court(), dep.wired ? '(wired)' : '(NOT the court!)');
}
dep.explorer = { court: EXPLORER + '/address/' + dep.court.address, chain: 'https://scan.testnet-chain.genlayer.com/address/' + guard };
dep.permit2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
save();
console.log(JSON.stringify({ testusd: usd, remit: guard, court: dep.court.address }, null, 1));
