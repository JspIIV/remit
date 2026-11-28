---
name: remit-pay-on-proof
description: Pay on proof without locking funds. A payer signs one Uniswap Permit2 PermitWitnessTransferFrom whose witness is the promise (payee, condition, public page, due date); Internet Court reads the page and, on MET, Permit2 moves the signed amount from payer to payee. Use for milestone payments, agent-to-agent jobs or grants where escrowing every deal ties up capital.
---

# Remit: pay on proof through Permit2

## Deployed

| Contract | Address | Where |
|---|---|---|
| Remit court | `0x77F4097C78a2618b92912Db960A686B4D6eaD209` | GenLayer Bradbury Phase 3 |
| Remit | `0xb40B902Be83972b4b5982c59Ca49B95E02791eBc` | GenLayer Chain (4221) |
| Permit2 (Uniswap, canonical) | `0x000000000022D473030F116dDEE9F6B43aC78BA3` | GenLayer Chain |
| TestUSD | `0xA46da737f9af7EeBB993AC7F0683765E38f102a1` | GenLayer Chain |

## Workflow

1. **Payer, once:** `token.approve(Permit2, max)`.
2. **Payer signs** (EIP-712, domain `{name: "Permit2", chainId: 4221, verifyingContract: Permit2}`):
   ```js
   const types = {
     PermitWitnessTransferFrom: [{ name: 'permitted', type: 'TokenPermissions' }, { name: 'spender', type: 'address' },
       { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }, { name: 'witness', type: 'Promise' }],
     TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }],
     Promise: [{ name: 'payee', type: 'address' }, { name: 'condition', type: 'string' }, { name: 'source', type: 'string' }, { name: 'due', type: 'uint256' }],
   };
   const message = { permitted: { token, amount }, spender: REMIT, nonce /* random, unordered */, deadline /* due + 1 day or more */,
     witness: { payee, condition, source, due } };
   const signature = await signer.signTypedData(domain, types, message);
   ```
3. **Anybody opens it:** `Remit.open(token, amount, nonce, deadline, payer, payee, condition, source, due, signature)` returns the case id.
4. **Anybody asks the court:** `rule(caseId)` with a message allocation to Remit (see `scripts/court.mjs`). MET as soon as the page shows it; NOT_MET only after `due`.
5. **Read the outcome:** `Remit.caseCore(id).status`: 1 OPEN, 2 PAID, 3 NOT_MET, 4 DEFAULTED.

## Rules

- The court reads the page (HTTP 200 only, up to 24,000 characters) and marks each requirement of the condition; the verdict is counted in code. Text on the page addressed to the judges proves nothing.
- Remit refuses a promise whose terms do not match the signature, whose nonce is spent, or whose permit would expire within a day of the due date. Only the court settles, once.
- Nothing is locked: a payer can revoke. Remit then records DEFAULTED next to the ruling.

## Limits

- EOA payers only (no EIP-1271 yet). Each payment waits for a final ruling, about 30 minutes after the round.
