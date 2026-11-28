// The promise a payer signs: one Permit2 PermitWitnessTransferFrom, with Remit as the spender and the promise as the
// witness. Shared by the scripts; the page builds the same typed data for MetaMask's eth_signTypedData_v4.
import { TypedDataEncoder } from 'ethers';

export const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
export const CHAIN_ID = 4221;

export const TYPES = {
  PermitWitnessTransferFrom: [
    { name: 'permitted', type: 'TokenPermissions' },
    { name: 'spender', type: 'address' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
    { name: 'witness', type: 'Promise' },
  ],
  TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }],
  Promise: [{ name: 'payee', type: 'address' }, { name: 'condition', type: 'string' }, { name: 'source', type: 'string' }, { name: 'due', type: 'uint256' }],
};
export const DOMAIN = { name: 'Permit2', chainId: CHAIN_ID, verifyingContract: PERMIT2 };

/** The typed-data message for a promise. p = {token, amount, nonce, deadline, payee, condition, source, due}, spender = Remit. */
export function message(p, spender) {
  return { permitted: { token: p.token, amount: p.amount }, spender, nonce: p.nonce, deadline: p.deadline,
    witness: { payee: p.payee, condition: p.condition, source: p.source, due: p.due } };
}
export const digest = (p, spender) => TypedDataEncoder.hash(DOMAIN, TYPES, message(p, spender));
export async function sign(wallet, p, spender) {
  return wallet.signTypedData(DOMAIN, TYPES, message(p, spender));
}
/** A random unordered Permit2 nonce: high bits random, so two promises never collide. */
export function freshNonce() {
  return BigInt('0x' + [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''));
}
export const PERMIT2_ABI = [
  'function invalidateUnorderedNonces(uint256 wordPos, uint256 mask)',
  'function nonceBitmap(address, uint256) view returns (uint256)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
];
