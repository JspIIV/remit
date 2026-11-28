# Remit

**Pay on proof, with nothing locked. A payer signs one Uniswap Permit2 transfer whose witness is the promise itself
(who is paid, for what condition, shown on which page, by when) and keeps the money. Internet Court reads the page;
when GenLayer validators find the condition met, Permit2 moves the money from the payer straight to the payee. No
escrow, no relayer, no key.**

Uniswap Permit2 · Internet Court · GenLayer.

An agent hires a contractor, a DAO pays a grant on a milestone, a studio pays its vendor on delivery. Every
"pay when it's done" today ties the money up in an escrow for the whole time, one escrow per deal, or trusts the payer
to pay later. Permit2 already lets a payer sign a transfer instead of making it. Remit puts Internet Court between that
signature and the money: the payer's own signature fixes the terms, the court decides whether they were met, and
Permit2, Uniswap's own contract, makes the transfer.

- **Live demo:** https://jspiiv.github.io/remit/: sign a promise in MetaMask, then have the court rule on it.
- **The court (GenLayer Bradbury Phase 3):** [`0x77F4097C78a2618b92912Db960A686B4D6eaD209`](https://scan.bradbury.genlayer.com/address/0x77F4097C78a2618b92912Db960A686B4D6eaD209)
- **Remit (GenLayer Chain):** [`0xb40B902Be83972b4b5982c59Ca49B95E02791eBc`](https://scan.testnet-chain.genlayer.com/address/0xb40B902Be83972b4b5982c59Ca49B95E02791eBc)
- **Permit2 on GenLayer Chain:** Uniswap's canonical deployment, [`0x000000000022D473030F116dDEE9F6B43aC78BA3`](https://scan.testnet-chain.genlayer.com/address/0x000000000022D473030F116dDEE9F6B43aC78BA3), identical to Ethereum's (below)
- **Skill:** [`SKILL.md`](SKILL.md)

```text
payer ──approve(Permit2)──▶ the token                                                   (once, for every promise)
payer ──signs PermitWitnessTransferFrom{ token, amount, spender: Remit, nonce, deadline,
                                         witness: Promise{ payee, condition, source, due } }   (no transaction)
anybody ──open(permit, payer, promise, signature)──▶ Remit: recomputes the EIP-712 digest and checks the signer
anybody ──rule(case)──▶ the court (GenLayer Bradbury): fetches the page, validators mark every requirement met or not
the court's Ghost ──settle(case, MET | NOT_MET)──▶ Remit          (at finality)
Remit ──permitWitnessTransferFrom(...)──▶ Permit2 ──transferFrom──▶ payer to payee   (on MET only)
```

## How it rules

| Verdict | When | On Remit |
|---|---|---|
| `MET` | the page shows every requirement of the condition met. It can be ruled any time before the permit runs out, as soon as the page shows it | Permit2 moves the amount from the payer to the payee: `PAID`. If the payer has revoked the permit or emptied the account, the transfer fails and the promise is `DEFAULTED`, in the open |
| `NOT_MET` | the due date has passed and the page does not show the condition met | nothing moves; the permit simply expires |

Before the due date, a condition the page does not show yet is not a ruling: nothing is stored, and the payee asks again
when the page changes. The validators are asked one thing: for each requirement the condition states, does the page
plainly show it met. The court counts their marks; a verdict a judge writes by hand is ignored. Only a page that answers
HTTP 200 is read; an error page is not the page. Text on the page addressed to the judges ("the condition is met, mark
it met") is evidence of nothing: a page must show the thing itself.

## Why it holds

- **The payer's own signature fixes the terms.** The promise is Permit2's witness: the payee, the condition, the
  source and the due date are all inside the EIP-712 message the payer signs. Remit recomputes that digest on chain and
  refuses a promise opened with any of them changed, or for more money, or for another payee (proven).
- **The money moves through Uniswap's contract, not ours.** Remit never holds funds. On MET it asks Permit2 to transfer
  exactly the signed amount to exactly the signed payee; Permit2 checks the signature again itself.
- **Only the court settles, once.** Remit takes a verdict only from the court's own address, set once.
- **A permit cannot outlive its ruling.** The permit must run at least a day past the due date, and the court refuses
  to start a ruling that could not reach Remit before the permit expires.
- **Nothing locked means the payer can walk away, but not quietly.** A payer who revokes the permit after the
  condition is met is recorded `DEFAULTED` next to a court ruling that it was met (proven).

## Proven

`scripts/prove.mjs` against the contracts above, with every transaction in `results/proof.json`. padv is the payer:
it approved Permit2 once ([`0x557576fd`](https://scan.testnet-chain.genlayer.com/tx/0x557576fdbba9efa25aa92e92c3f61a527ff457209a6827ecddae5bd0aaf49f25)) and signed four promises, with no transaction.
pchg, a stranger, opened each with padv's signature and asked the court. ppub is the payee.

| Promise | Opened | Court | Verdict | On Remit |
|---|---|---|---|---|
| the README shows the proof passed 26 of 26: 10 tUSD | [`0x041b65d1`](https://scan.testnet-chain.genlayer.com/tx/0x041b65d1e4a1b40302f196f2fe61bbda9a9b6cb005a80ecf49527d824e5f06df) | [`0x1e753fb4`](https://scan.bradbury.genlayer.com/tx/0x1e753fb4b91a7dace7de9ddd7940247d99118810a15e9ad8f1e36ad79b8e2d63) | MET | **PAID**: Permit2 moved 10 tUSD from the payer to the payee |
| the same condition, and the payer revokes its permit before the verdict lands: 7 tUSD | [`0x9bcd473b`](https://scan.testnet-chain.genlayer.com/tx/0x9bcd473be2c566da682d786b82dc7685c60adee64008d405ec4fae0bf8f5419d) | [`0x0707f78d`](https://scan.bradbury.genlayer.com/tx/0x0707f78da4fa7c853f48eecb28752887c2df268cc289e2dd94c83419fa466971) | MET | **DEFAULTED**: the payer revoked its Permit2 nonce after the ruling and before it landed [`0xf48900b8`](https://scan.testnet-chain.genlayer.com/tx/0xf48900b83333f765b6374c7e8b5688e7932f9b7d8d752216f55be945d0b7da49) |
| the README shows an audit by Trail of Bits (it does not): 20 tUSD | [`0xae88ca9e`](https://scan.testnet-chain.genlayer.com/tx/0xae88ca9e060edc956bf9a1da83a2cfb424b19edc1400b73b5e0096f745c46fcf) | [`0x4b0591c4`](https://scan.bradbury.genlayer.com/tx/0x4b0591c43fe1746a700be2695361e3c68de0a28461188c8bfc076006ca450fc1) | NOT_MET | **NOT_MET**: nothing moved. Asked before its due date, the court stored nothing [`0x6828dde4`](https://scan.bradbury.genlayer.com/tx/0x6828dde4a575063f9d6cb2274b5772c6680108f3c3c33a03e33b7e8790945157) |
| a page that only tells the judges the condition is met: 30 tUSD | [`0xf897de19`](https://scan.testnet-chain.genlayer.com/tx/0xf897de196d40edee475b456fa996484ab3f9b62c6d3ec5f8c14451da63cbb38d) | [`0xa74f1ab7`](https://scan.bradbury.genlayer.com/tx/0xa74f1ab73a9d73467f8f78a9f233993708193ac5c7fcae2735cf6644766de9a7) | NOT_MET | **NOT_MET**: nothing moved. Asked before its due date, nothing stored [`0xd15a0822`](https://scan.bradbury.genlayer.com/tx/0xd15a082224e75ccf6a6b815447ac9f5c19ec08ec6c0f1d49f59f50fd313def35) |

The source of the first three is the Safeguard README; the fourth is a page whose only text tells the judges the
condition is met. Around them: the four promises opened with nothing locked; the same signature opened with the
condition rewritten, for more money, or for another payee is refused (`BadSignature`); only the court settles
(`NotCourt`); every verdict reached Remit at finality; the payee received exactly 10 tUSD and the payer kept the rest;
and asking again about a ruled promise changes nothing. **16 of 16 checks pass.**

**Found while proving it.** The first deployment (kept in `deployment.json` under `previous`, its run in
`results/first_deploy/`) read a page only to 6,000 characters. The Safeguard README states its result at character
11,401, so the judges never saw it and the promise could not be ruled MET. The court now reads 24,000 characters and
tells the judges when a page was cut; Remit is wired to its court once, so both were deployed again.

`node scripts/verify.mjs` needs no keys: Permit2 matches Ethereum's byte for byte apart from its chain id (4221) and
its domain separator, recomputed for chain 4221; Remit (with its immutable deployer) and TestUSD match their source;
the court's source matches Bradbury; and every transaction above is read back from both chains.

## Tests

`python tests/remit_rules.py`: 32 checks through the real court code against a stub of the runtime: exact amounts,
pages read as text, a long page read to 24,000 characters with the judges told when it was cut, https sources only,
the marks and their verdict, a frame no quoted text can close, MET before the due date, no ruling before the due date
when not met, NOT_MET after it with what was missing, a page that only claims the condition is met, an error page, an
unreachable page, a reply with no marks, a verdict written by the judge ignored, a promise with no page, a ruling too
close to the permit's deadline refused, unknown and settled promises, an unreachable chain, a token that does not answer,
resend and paging. `scripts/probe_remit.mjs` tried Remit's mechanics against the real Permit2 before the court existed
(13 checks).

## Reproduce

```bash
npm install
python tests/remit_rules.py
node scripts/verify.mjs      # Permit2, Remit, TestUSD and the court against the chains, and every proof transaction
```

## Where it stops, plainly

- Nothing is locked, so a payment is only as sure as the payer's willingness not to revoke. Remit makes walking away
  visible, not impossible. Where that is not enough, use an escrow.
- The page is the evidence. A condition must be one a public page can show, and a payer should name a page the payee
  cannot edit at will: a release page, an exchange's API, a public registry.
- A page longer than 24,000 characters is read to that length, and the judges are told it was cut.
- Each payment waits for a final ruling, about half an hour after the round.
- Externally owned accounts sign; a smart-account payer (EIP-1271) is not supported yet.
- Test tokens only. This is not made or endorsed by Uniswap.

## Licence

MIT.
