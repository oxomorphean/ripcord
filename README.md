# Ripcord

![The sentence "Keep 12 ZEC, sell if it drops 15%" above the ZEC price](src/app/opengraph-image.png)

**[Open Ripcord](https://ripcord-flax.vercel.app)**. Everything but a real sale works without a wallet.

A private stop-loss for ZEC, for people who hold it in their own wallet. Your ZEC stays in that wallet
and your stop price stays in your browser. When the price breaks, you approve once in NoirWallet, and
USDT or USDC arrives on BNB Chain.

> Keep 12 ZEC, sell if it drops 15%, into USDT

**Not done yet:** a sale with real ZEC. The prices, the quotes and NEAR's signatures on them are real.
The payment itself is tested against a stand-in.

A stop price on an exchange is a secret you share with the exchange, and holding ZEC there gives up
the reason to hold ZEC. Until you sell with Ripcord, our server and NEAR are not told your price, your
exact amount or your addresses.

Zcash has no dollars to sell into. BNB Chain does. Each sale brings a ZEC holder's money there as USDT,
to an address they control, where they can keep it or spend it.

| Worth a look                          | Where                                                                                                                 |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| One yes moves shielded ZEC            | [noir.ts](src/lib/noir.ts), [tested in Chrome](e2e/wallet.spec.ts) against a stand-in that refuses as the wallet does |
| The server never hears the stop       | [A browser test](e2e/wallet.spec.ts) reads every request the page makes                                               |
| No address is shown unsigned          | [signed.ts](src/lib/signed.ts) checks NEAR's signature in the browser                                                 |
| The dollars are read from the chain   | [bsc.ts](src/lib/server/bsc.ts) reads the payout back from BNB Chain                                                  |
| A stop is shown with its bad side too | **Past crashes** in the app, and how often the price came back within 30 days                                         |

## Try it

```bash
npm ci
npm run build
npm start
```

Open http://127.0.0.1:3601. It needs Node 24 or newer and no keys.

1. Change the sentence, or drag the orange line. Each moves the other.
2. **Past crashes** plays your plan through real ZEC days, minute by minute.
3. **Arm in practice** runs a plan on the live price, and a button lets you make the price fall.
4. **Arm** watches for real. When the level breaks, NoirWallet opens with the sale filled in. Any
   other Zcash wallet can scan the same one-time address.
5. **Everyone else** shows what an outsider can see.

Some sentences to try, in English or Vietnamese:

```
12 ZEC, sell half at -10%, the rest at -20%
sell 5 of my 10 ZEC if it drops $100, for 2 weeks
12 ZEC, trail 12%, into USDC
12 ZEC, stop 880, take profit 1300, until Friday
12 ZEC, sell a quarter each at 1200, 1300, 1400, 1500
Giữ 12 ZEC, giảm 15% thì bán
```

What it understood is on the chart before anything is armed. When a sentence does not say clearly how
much to sell, or when, Ripcord does not arm it. A plan has four levels at most.

## How a sale runs

```
your browser              Ripcord server        NEAR Intents 1Click      BNB Chain
holds the plan
asks the price     ─────▶ price of 4 sources
level breaks, 20 s
asks for a swap    ─────▶ passes it on   ─────▶ one-time Zcash address, signed
checks NEAR's signature
you approve in NoirWallet: shielded ZEC ──────▶ swaps
                                                pays out          ─────▶ USDT at your address
reads the payout   ─────▶ asks a BNB Chain node ───────────────────────▶ block number
```

- A price counts only when at least two fresh sources agree within 2%, and it has to stay past the
  level for 20 seconds. One wrong print on one exchange sells nothing.
- **The browser checks NEAR's signature itself** before it shows an address, and that NEAR signed it
  for this amount, your two addresses and this token. If anything between NEAR and the page changes
  the address or hands over an old quote, our own server included, the page refuses it. [The check](src/lib/signed.ts) needs no
  library, and [its test](tests/signed.test.ts) uses a real quote. The same check runs once
  when you arm, so you do not find out during a crash that it fails.
- If the swap fails, NEAR sends the ZEC back to your own transparent address. The page rings and offers
  to sell it again. The signed quote stays in the browser as proof, in case the ZEC does not come back.
- The amount that landed is read back from BNB Chain, with its block, and not taken from NEAR's report.

### With NoirWallet

The page follows [NoirWallet's Provider API](https://docs.zknoir.com/developers/provider-api) and what
its source does with each call.

- When a level breaks, the wallet opens on the payment itself. A wallet that knows this page needs one
  yes. It locks itself after 15 minutes, and then asks for its password first. Behind other tabs the
  page rings until you come, and opens the wallet then. A no holds: it does not open again by itself.
- Whoever holds 12 ZEC cannot sell 12, because the wallet's own fee is missing. The page asks the wallet
  for the most it can send, says so before you arm, and offers the amount that fits. "Keep all my ZEC"
  gets its number the same way. That number never leaves the page.
- If the wallet holds less by the time the level breaks, one button sells what is there.
- ZEC that NEAR sent back lies at your transparent address, a little less than before. "Sell again" pays
  from there, minus the fees. "Shield it again" moves it back into the shielded pool.
- The wallet's reasons are told apart: a no, too little ZEC, still catching up with the chain. When it
  cannot say whether it paid, the page does not ask for a second payment.

### Plans that sell on their own

With a NEAR Intents partner key the server can also sell while you sleep, through the
[Agent API](https://docs.near-intents.org). One passkey signature creates an account that holds the
ZEC and may do two things: swap into the dollar you chose, and pay the two addresses you signed. The
watcher's grant cannot send money anywhere else. The server has to store these plans, and does so
encrypted.

- When a crash breaks two levels at once, all the ZEC is sold before any dollars are paid out. Dollars
  can wait.
- If you send a little first to see that it arrives, that part is watched at once, and the page gives
  you a new address for the rest. NEAR's deposit addresses take one payment each.
- Once a level has broken, ZEC that arrives later is not sold. Neither is ZEC well beyond the plan's
  amount. Both go home when the plan ends.
- A route that refuses a sale is asked again for about three quarters of an hour, and one that gives no
  fair quote until the plan ends. Then that ZEC goes home, and the plan says that it needs you. Dollars and ZEC that are
  on their way to you are tried again until they arrive.
- It never sells more than 25% under the market, however long the route stays thin. With no trusted
  price to compare with, that is 50% under the last one.

## Who sees what

|                                                | Your ZEC wallet pays  | The stop price | The swap                      | USDT arrives |
| ---------------------------------------------- | --------------------- | -------------- | ----------------------------- | ------------ |
| Anyone reading the blockchains                 | amount, not from whom | no             | yes, or no with a partner key | yes          |
| NEAR Intents                                   | yes                   | no             | yes                           | yes          |
| Ripcord's server, wallet plans                 | when you sell         | **no**         | yes                           | yes          |
| Ripcord's server, plans that sell on their own | yes                   | yes            | yes                           | yes          |

Before a wallet plan sells, the page asks the server only what every visitor asks: the ZEC price, and
what a round size costs to swap. [A browser test](e2e/wallet.spec.ts) reads every request to make sure.
The page asks for the price every 5 seconds, near a level or far from it, because asking faster would
give the level away. The server can still see that a page stays open, and roughly how much ZEC was
typed. A page in the background stops asking unless it watches a plan, so the server can guess that
there is one.

When you sell from your wallet, our server asks NEAR for you. NEAR learns the amount and the two
addresses but not your IP address. Our server sees all three and stores none of them. It only counts
requests per IP address in memory, against abuse. Whoever hosts it may log who connected and when.

What Ripcord does not hide: the ZEC payment and the dollar payout are both public. Someone who compares
amounts and times can guess that they belong together. A payout address that is already known to be
yours tells them who, so use a new one.

## Limits worth knowing

- **A stop does not guarantee its price.** Zcash takes several minutes to confirm and the price keeps
  moving. In a fast crash you get less than the level says. A stop may land up to 10% under its quote;
  below that NEAR undoes the swap and the ZEC comes back. **Past crashes** counts those minutes too.
- **Stops often sell too early.** The page counts how often your level broke in the past 12 months and
  how often the price came back within 30 days. For ZEC in 2026 that was nearly always. We show it
  before you arm.
- **Size matters.** On 31 December 2026 the route quoted about 8 minutes for 300 ZEC, about 38 minutes
  for 500 ZEC, and had no room for 1,000 ZEC in one sale. The page shows the time and refuses to arm
  what the route will not take, so large plans have to sell in steps.
- For wallet plans the page is the watcher, so it has to stay open on a device that is awake. If the
  device slept, the page says from when to when nobody watched. Chrome also turns off tabs that were
  left alone for hours, unless they may send notifications or are pinned. The page says so when it
  has no such permission.
- NEAR pays ZEC to transparent addresses only, so ZEC that comes back has to be shielded again.
- The signature protects what passes through the server, not the page itself. A server that sends you
  another page can drop the check. If you do not want to trust one, run your own copy.
- No sale with real ZEC has been made with this code yet. The payment steps are tested against a
  stand-in that checks every request against NEAR's published schemas, and against one that opens the
  same windows and gives the same refusals as NoirWallet's source.

## Tests

```bash
npm run verify
```

```bash
npm run test:e2e
```

`verify` runs the types, the linter, the unit tests and the build. Two unit tests play thousands of
random runs of lost answers, reloads, forgetful owners and restarts, one for sales from the wallet and
one for sales on their own. They check that no coin is lost, sold twice or asked for twice, also when
NEAR fails a swap or sends the ZEC back. A third writes 6,000 made-up plans as sentences and reads them
back, and [thousands of phrases](tests/phrases.test.ts) in both languages have to be read right. In the browser, [a storm](e2e/storm.spec.ts) presses, types and resizes at random while the price
jumps and the network fails.
`test:e2e` needs `npm run build` first and uses the installed Chrome.

## Where things are

| Path                   | What it does                                                 |
| ---------------------- | ------------------------------------------------------------ |
| `src/lib/sentence/`    | Reads English and Vietnamese sentences, on the device, no AI |
| `src/lib/engine.ts`    | Decides which prices to trust and when a level has broken    |
| `src/lib/local.ts`     | Plans that live in the browser                               |
| `src/lib/hold.ts`      | Selling from the owner's wallet                              |
| `src/lib/signed.ts`    | Checks NEAR's signature on every quote, in the browser       |
| `src/lib/runner.ts`    | Selling on its own, safe to repeat after any failure         |
| `src/lib/server/`      | Prices, the swap relay, the Agent API, encrypted storage     |
| `scripts/near-mock.ts` | The stand-in for NEAR used by the tests                      |

Settings are in [.env.example](.env.example). The code is under the [MIT License](LICENSE).
