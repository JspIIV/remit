// Helpers shared by the proof and the probes: the deployment, an EVM wallet on GenLayer Chain, the court client, and
// asking the court with the message fee its ruling needs to reach Remit.
import { Wallet, JsonRpcProvider, Contract, AbiCoder } from 'ethers';
import fs from 'fs'; import os from 'os'; import path from 'path'; import url from 'url';
import { compile } from './compile.mjs';
import { client, reader, fees } from './net.mjs';

export const ROOT = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..');
export const dep = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployment.json'), 'utf8'));
export const provider = new JsonRpcProvider('https://rpc.testnet-chain.genlayer.com', 4221);
const KS = path.join(os.homedir(), '.genlayer', 'keystores');
// Keystore passwords come from the environment (PCHG, PADV, PPUB); none is written here.
const PW = { pchg: process.env.PCHG, padv: process.env.PADV, ppub: process.env.PPUB };

export async function wallet(name) {
  if (!PW[name]) throw new Error(`set ${name.toUpperCase()} to the ${name} keystore password`);
  return (await Wallet.fromEncryptedJson(fs.readFileSync(path.join(KS, name + '.json'), 'utf8'), PW[name])).connect(provider);
}
export async function remitAt(signer) {
  return new Contract(dep.remit.address, (await compile('Remit')).abi, signer);
}
export async function usdAt(signer) {
  return new Contract(dep.testusd.address, (await compile('TestUSD')).abi, signer);
}
export const anybody = reader();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The fee for a write whose ruling sends one message to Remit; without it the message is recorded but never runs. */
export async function messageFees(gl) {
  const gasLimit = 400000n, maxGasPrice = 1000000000n, budget = gasLimit * maxGasPrice;
  const messageAllocations = [{ messageType: 0, onAcceptance: false, recipient: dep.remit.address, budget, feeParams: AbiCoder.defaultAbiCoder().encode(['uint256', 'uint256'], [gasLimit, maxGasPrice]) }];
  const est = await gl.estimateTransactionFees({ totalMessageFees: budget, messageAllocations });
  return { distribution: est.distribution, feeValue: est.feeValue, messageAllocations };
}

/** Ask the court to rule on an open promise; wait until the round is accepted. Returns {hash, status, result, ruling}. */
export async function ask(gl, safeTxHash) {
  const hash = await gl.writeContract({ address: dep.court.address, functionName: 'rule', args: [safeTxHash], value: 0n, fees: await messageFees(gl) });
  let t;
  for (let i = 0; i < 90; i++) {
    await sleep(10000);
    t = await anybody.getTransaction({ hash });
    if (['ACCEPTED', 'FINALIZED', 'UNDETERMINED', 'CANCELED'].includes(t.statusName)) break;
  }
  const ruling = JSON.parse(await anybody.readContract({ address: dep.court.address, functionName: 'ruling', args: [safeTxHash] }));
  return { hash, status: t?.statusName, result: t?.txExecutionResultName, ruling };
}

/** Wait until Remit has settled the case (the court's message lands at finality); returns its status. */
export async function landed(remit, id, minutes = 45) {
  for (let i = 0; i < minutes * 2; i++) {
    const c = await remit.caseCore(id);
    if (Number(c.status) > 1) return Number(c.status);
    await sleep(30000);
  }
  return 0;
}

export { client, fees, compile };
