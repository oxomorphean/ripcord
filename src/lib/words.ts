import type { Problem } from "./plan";
import type { Day } from "./series";
import type { Traces } from "./view";

export type Locale = "en" | "vi";

const dayOf = (at: number, locale: Locale) =>
  new Date(at).toLocaleDateString(locale === "en" ? "en-GB" : "vi", {
    day: "numeric",
    month: locale === "en" ? "short" : "numeric",
  });
/** From when to when, with the day named twice only if the night lies between. */
function span(from: number, to: number, locale: Locale): string {
  const [start, end] = [from, to].map((at) =>
    new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
  );
  const [first, last] = [dayOf(from, locale), dayOf(to, locale)];
  return `${first}, ${start} – ${first === last ? "" : `${last}, `}${end}`;
}

/** Interface text, kept to desk terms. */
const en = {
  example: "Keep 12 ZEC, sell if it drops 15%, into USDT",
  others: [
    ["Trailing", "12 ZEC, trail 12%, into USDT"],
    ["In steps", "12 ZEC, sell half at -10%, the rest at -20%"],
    ["Stop and target", "12 ZEC, stop 880, take profit 1300"],
  ],
  sentence: "Your plan",
  now: "now",
  you: "You",
  outside: "Everyone else",
  view: "Who is looking",
  atStop: "Stop",
  atTarget: "Target",
  follows: "follows the top",
  onlyYou: "only you know",
  cost: "Cost per sale",
  refusedSize: (zec: string, small: boolean) =>
    small
      ? `${zec} ZEC is too little for the route.`
      : `No room for ${zec} ZEC in one sale right now. Sell in steps.`,
  touched: "Past 12 months",
  touchedBody: (n: number, back: number, further: number) =>
    n === 0
      ? "never hit"
      : `hit ${n}×, fell up to ${further}% more, ${back === n ? "all" : back} recovered in 30 days`,
  date: (at: number) => dayOf(at, "en"),
  arm: "Arm",
  practise: "Arm in practice",
  rehearse: "Past crashes",
  another: "Another day",
  close: "Close",
  back: "Back",
  dayNames: {
    "2026-06-05": ["5 Jun", "fell 45% in 7 hours"],
    "2026-12-04": ["4 Dec", "rose 8%, then fell to −14%"],
    "2026-08-22": ["22 Aug", "a one-minute flash to 692"],
    "2026-02-05": ["5 Feb", "touched −16%, then came back"],
  } as Record<Day, [string, string]>,
  replay: (minutes: number) =>
    minutes
      ? `Real prices, sold ${minutes} min after the level broke`
      : "Real prices, minute by minute",
  undone: "The price fell over 10% while the ZEC was on its way, so NEAR would have sent it back.",
  outAt: "Out at",
  outAfter: (h: number, m: number) => `after ${h ? `${h} h ` : ""}${m} min`,
  lowest: "Lowest after",
  dayEnd: "Day ended",
  versusHold: "Against holding",
  noExit: "The stop never fired",
  notSold: "not sold",
  flash: "Under the stop too briefly, so nothing was sold.",
  problems: {
    no_amount: "How much ZEC?",
    no_exit: "At what price, in dollars?",
    too_many: "Four levels at most",
    already_crossed: "The price is already past that level",
    too_close: "Too close to the price: it would sell at once",
    duplicate_level: "Two exits at the same price",
    no_share: "How much of it?",
    no_end: "Until when? 30 days if you leave it out.",
    which_dollar: "USDT or USDC?",
    only_price: "Only the price of ZEC can start a sale",
  } as Record<Problem, string>,
  outsideBefore: "Nothing yet. After a sale:",
  outsideFunded: "Your payment when you make it, the rest after a sale:",
  outsidePractised: "Practice leaves no trace. A real sale shows:",
  outsideTitle: "What the chains show",
  peeked: "What everyone else sees",
  outsideRows: (
    { payments, payouts, back }: Traces,
    zec: string,
    dollars: string,
    sealed: boolean,
  ): [where: string, what: string, how: string][] => [
    [
      "Zcash",
      `${zec} ZEC`,
      (payments > 1
        ? `leaves the shielded pool in ${payments} payments, each to a one-time address`
        : "leaves the shielded pool for a one-time address") +
        (back ? `. ${formatZec(back)} ZEC came back, to a transparent address` : ""),
    ],
    payouts
      ? [
          "BNB Chain",
          dollars,
          payouts > 1
            ? `reaches an address in ${payouts} parts, minutes after each payment`
            : "reaches an address, minutes later",
        ]
      : ["BNB Chain", "", "Nothing so far."],
    [
      "Nobody sees",
      "",
      sealed
        ? "your stop, that you have one, and the sale between the two"
        : "your stop, and that you have one",
    ],
  ],
  outsideNote: (sealed: boolean, kept: boolean, told: boolean) =>
    [
      "Matching amounts and times can still link the two payments.",
      sealed
        ? "NEAR's operators can see inside the private ledger."
        : "The swap itself is public on NEAR.",
      !kept
        ? "Whoever runs this server can read the plan."
        : told
          ? "The plan itself stays in this browser; this server saw the amount and your addresses, not your stop."
          : "The plan itself stays in this browser; this server is not told of it.",
    ].join(" "),
  running: {
    practice: "Practice",
    live: "Live",
    wallet: "ZEC in your wallet",
    signing: "Waiting for your signature",
    funding: "Waiting for your ZEC",
    watching: "Watching",
    returning: "Sending ZEC back",
    done: "Finished",
    review: "Needs you",
  },
  reviewBody:
    "One step could not be finished or proven. It is not tried again until a person looks.",
  goesHome: (zec: string, to: string) => `${zec} ZEC is on its way back to ${to}.`,
  wentHome: (zec: string, to: string) => `${zec} ZEC went back to ${to}.`,
  stop: "Stop",
  drop: "Drop the price",
  lift: "Lift the price",
  madeUp: "Made-up price",
  armed: "armed",
  checking: (s: number, asks: boolean) =>
    `Past the level, ${asks ? "asks you" : "sells"} in ${s} s`,
  stopLive: "Stop and return ZEC",
  stray: (address: string, to: string) =>
    `If you already paid ${address}, that swap still runs: the dollars go to ${to}, or the ZEC comes back to you.`,
  ending: "Stopped. The payment under way still arrives at your address.",
  late: "Stopped. ZEC that still arrives is sent back to you.",
  keep: "Copy a private link to this plan",
  scan: "Scan to pay",
  soldTitle: "Sold",
  newPlan: "New plan",
  sources: (n: number) => `${n} price sources`,
  notWatching: "Not watching",
  stopped: "Stopped",
  stale: (s: number) => `no price for ${s < 120 ? `${s} s` : `${Math.round(s / 60)} min`}`,
  ifHeld: (dollars: string, price: string) => `Unsold it would be ${dollars} at ${price}`,
  steps: { crossed: "Crossed", sold: "Sold", landed: "On BNB Chain", practiceLanded: "Paid out" },
  seconds: (n: number) => `${n} s`,
  who: "Who sells",
  byWallet: ["I approve it", "Your ZEC stays in your wallet"],
  byWatcher: ["The watcher does", "Works while you sleep"],
  walletRules: "Your ZEC stays in your wallet. When the price crosses:",
  walletSteps: (zec: string, parts: number, into: string, address: string) => [
    "you approve on this page, so keep it open",
    parts > 1
      ? `you pay each step to its own one-time address, ${zec} ZEC in all`
      : `you pay ${zec} ZEC to a one-time address`,
    `${into} arrives at ${address}`,
  ],
  walletRisk: "No guaranteed price: it moves while Zcash confirms, which takes minutes.",
  until: (at: number) => `until ${dayOf(at, "en")}`,
  unwatched: (from: number, to: number) =>
    `Nobody watched on ${span(from, to, "en")}: the watcher slept or had no price.`,
  keepOpen: "This page is the watcher: keep it open and this device awake.",
  touchToRing: "Click anywhere once, so it may ring.",
  mayDoze: "An idle tab may be turned off, unless it may notify you.",
  pinTab: "An idle tab may be turned off, so pin this one.",
  allowNotes: "Allow notifications",
  keepAwake: "Keep the screen on",
  awake: "Screen stays on",
  practiceSale: "With real ZEC your wallet asks you first.",
  checkWallet: "Your wallet was already asked to pay. Look there before you pay again.",
  keepOpenDone: "The price crossed your level. Approve the sale.",
  selling: "Selling",
  byHand: "By hand",
  send: (zec: string) => `Send ${zec} ZEC`,
  refundTo: "If the swap fails, ZEC comes back to",
  sellNow: "Sell now",
  sellAgain: "Sell again",
  signedByNear: "signed by NEAR",
  copyProof: "Copy the signed quote",
  failedSale:
    "NEAR says this swap failed and has not sent the ZEC back yet. Its signed quote is your proof if you have to ask NEAR for it.",
  refundedSale:
    "NEAR could not finish this sale and sent the ZEC to your return address. Once it is back in your wallet you can sell it again.",
  approve: "Approve the sale",
  approveNoir: "Sell with NoirWallet",
  approveOther: "Pay from another wallet",
  atLeast: (dollars: string, into: string) => `at least ${dollars} ${into}, or your ZEC back`,
  fresh: (s: number) => `good for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`,
  again: "New address",
  sent: "I have sent it",
  notSent: "I have not sent it",
  looking: "Looking for your payment",
  onItsWay: "On its way",
  soFar: (spent: number, usual: number) =>
    spent <= usual ? `, ${spent} of about ${usual} min` : `, ${spent} min so far`,
  minutes: (n: number) => `about ${n} min`,
  askTitle: "Approve",
  address: "Dollars go to",
  addressHint: "0x… on BNB Chain, best a new one",
  returnTo: "ZEC comes back to",
  returnHint: "t1… NEAR pays only this kind",
  homeFromNoir: "ZEC address from NoirWallet",
  dollarsFromNoir: "BNB address from NoirWallet",
  allInNoir: "All that NoirWallet holds",
  walletHolds: (most: string, zec: string) =>
    most !== "0"
      ? `NoirWallet can send ${most} ZEC after its fee. This plan needs ${zec}.`
      : `NoirWallet has no shielded ZEC to send yet. This plan needs ${zec}.`,
  useAmount: (zec: string) => `Use ${zec} ZEC`,
  sellPart: (zec: string) => `Sell ${zec} ZEC`,
  shield: "Shield it again",
  shielded: "NoirWallet is shielding it.",
  lookInNoir: "Look in NoirWallet whether it worked.",
  rules: "You sign once. The watcher can then do only this:",
  ruleSell: (zec: string, into: string) => `sell up to ${zec} ZEC for ${into}`,
  rulePay: (address: string) => `pay the ${"dollars"} to ${address}`,
  ruleReturn: "send unsold ZEC back to you",
  ruleUntil: (date: string) => `until ${date}`,
  next: "Continue",
  nearSays: "What NEAR says you are signing",
  sign: "Sign with passkey",
  signing: "Waiting for your passkey",
  risk: "The NEAR Agent API is an experimental beta. You can lose everything you put in it. A stop does not guarantee its price.",
  accept: "I understand",
  deposit: "Send your ZEC here",
  depositRest: "Send the rest here",
  partCame: (got: string, all: string) =>
    `${got} of ${all} ZEC arrived and is watched. This is a new address, because each takes one payment.`,
  depositBody: (zec: string) => `${zec} ZEC, from a shielded balance`,
  pay: "Pay with NoirWallet",
  openWallet: "Open wallet",
  copy: "Copy",
  copied: "Copied",
  unsupported: "This browser has no passkeys.",
  verify: "See on BscScan",
  confirmed: (block: string) => `Read back from block ${block}`,
  errors: {
    no_storage:
      "This browser keeps nothing for this site, so a plan would be lost. Allow site data first.",
    already_armed: "A plan is already armed in this browser. Stop it first.",
    no_price: "No trusted price right now. Try again in a moment.",
    no_partner_key: "This server can only practise.",
    no_address: "Add a BNB Chain address.",
    address_invalid: "That is not a BNB Chain address.",
    address_checksum: "One character in that address is wrong.",
    address_contract: "That is the token's own contract. Money sent there is lost.",
    return_invalid: "That is not a Zcash mainnet address.",
    return_shielded:
      "NEAR can only send ZEC to a transparent address (t1…). Your wallet can shield it again.",
    route_refused: "NEAR does not take this amount right now, or not to this address.",
    no_quote: "No quote right now. Try again in a moment.",
    thin_market: "The quote is far under the market. Try again in a moment.",
    nothing_to_pay: "There is nothing to pay any more.",
    not_signed:
      "An address came back that NEAR did not sign, so it is not shown. Try again in a moment.",
    signature_changed:
      "NEAR's signature does not check out right now, so this page could not sell for you. Nothing was armed.",
    old_browser: "This browser is too old to check NEAR's signature. Update it first.",
    clock_wrong: "This device's clock is wrong. Set it right first.",
    refunded: "ZEC came back",
    swap_failed: "Swap failed",
    payment_seen: "Your payment was seen. It is on its way.",
    payment_lost:
      "Your wallet sent it, but the payment never reached the chain. Look there before you pay again.",
    payment_not_seen: "No payment was seen. If you sent none, approve again.",
    incomplete_deposit: "Less ZEC arrived than the sale needs. NEAR sends it back.",
    slow_down: "Too many tries. Wait a minute.",
    not_found: "This plan is not on this server any more.",
    passkey_cancelled: "Nothing was signed.",
    wallet_cancelled: "NoirWallet sent nothing.",
    wallet_late: "NoirWallet closed its window after 2 minutes with no answer. Nothing was sent.",
    wallet_updated: "NoirWallet has updated itself. Click once more to reconnect.",
    wallet_change:
      "What your last payment left over is still confirming. Try again in about 4 minutes.",
    wallet_short: "NoirWallet does not hold enough for this sale and its fee. Nothing was sent.",
    wallet_busy:
      "NoirWallet is still catching up with the chain and sent nothing. Try again in a moment.",
    wallet_silent: "NoirWallet did not say how much it holds. Open it, let it catch up, try again.",
    wallet_empty: "NoirWallet has no shielded ZEC to send yet.",
    other: "That did not work. Nothing was sent.",
  } as Record<string, string>,
};

export type Words = typeof en;

const vi: Words = {
  ...en,
  example: "Giữ 12 ZEC, giảm 15% thì bán, đổi sang USDT",
  others: [
    ["Bám đỉnh", "12 ZEC, giảm 12% từ đỉnh thì bán sang USDT"],
    ["Từng nấc", "12 ZEC, giảm 10% bán một nửa, giảm 20% bán nốt"],
    ["Cắt lỗ, chốt lời", "12 ZEC, cắt lỗ 880, chốt lời 1300"],
  ],
  sentence: "Lệnh của bạn",
  now: "bây giờ",
  you: "Bạn",
  outside: "Người ngoài",
  view: "Ai đang nhìn",
  atStop: "Mức cắt",
  atTarget: "Mức chốt",
  follows: "bám theo đỉnh",
  onlyYou: "chỉ bạn biết",
  cost: "Phí mỗi lần bán",
  refusedSize: (zec, small) =>
    small
      ? `${zec} ZEC ít quá, tuyến đổi không nhận.`
      : `Lúc này không bán được ${zec} ZEC trong một lần. Hãy chia làm nhiều nấc.`,
  touched: "12 tháng qua",
  touchedBody: (n, back, further) =>
    n === 0
      ? "chưa chạm lần nào"
      : `chạm ${n} lần, rơi thêm tới ${further}%, ${back === n ? "đều hồi" : `hồi ${back} lần`} trong 30 ngày`,
  date: (at) => dayOf(at, "vi"),
  arm: "Đặt lệnh",
  practise: "Chạy thử",
  rehearse: "Ngày sập",
  another: "Ngày khác",
  close: "Đóng",
  back: "Quay lại",
  dayNames: {
    "2026-06-05": ["5/6", "rơi 45% trong 7 giờ"],
    "2026-12-04": ["4/12", "lên 8% rồi xuống −14%"],
    "2026-08-22": ["22/8", "sập một phút xuống 692"],
    "2026-02-05": ["5/2", "chạm −16% rồi hồi lại"],
  },
  replay: (minutes) =>
    minutes ? `Giá thật, bán ${minutes} phút sau khi chạm mức` : "Giá thật từng phút",
  undone: "Giá rơi hơn 10% khi ZEC còn trên đường, nên NEAR sẽ trả ZEC lại.",
  outAt: "Bán ở",
  outAfter: (h, m) => `sau ${h ? `${h} giờ ` : ""}${m} phút`,
  lowest: "Đáy sau đó",
  dayEnd: "Cuối ngày",
  versusHold: "So với giữ nguyên",
  noExit: "Lệnh không kích hoạt",
  notSold: "không bán",
  flash: "Giá nằm dưới mức cắt chưa đủ lâu nên không bán.",
  problems: {
    no_amount: "Bao nhiêu ZEC?",
    no_exit: "Bán ở giá bao nhiêu đô?",
    too_many: "Nhiều nhất bốn mức giá",
    already_crossed: "Giá đã qua mức đó rồi",
    too_close: "Quá sát giá hiện tại, sẽ bán ngay",
    duplicate_level: "Hai mức trùng nhau",
    no_share: "Bán bao nhiêu?",
    no_end: "Đến khi nào? Bỏ trống là 30 ngày.",
    which_dollar: "USDT hay USDC?",
    only_price: "Lệnh chỉ bán theo giá ZEC",
  },
  outsideBefore: "Chưa thấy gì. Sau khi bán:",
  outsideFunded: "Khoản ZEC khi bạn nạp, phần còn lại sau khi bán:",
  outsidePractised: "Chạy thử không để lại dấu vết. Bán thật sẽ thấy:",
  outsideTitle: "Trên chuỗi thấy gì",
  peeked: "Người ngoài chỉ thấy thế này",
  outsideRows: ({ payments, payouts, back }, zec, dollars, sealed) => [
    [
      "Zcash",
      `${zec} ZEC`,
      (payments > 1
        ? `rời phần ẩn danh trong ${payments} lần trả, mỗi lần tới một địa chỉ riêng`
        : "rời phần ẩn danh, tới một địa chỉ dùng một lần") +
        (back ? `. ${formatZec(back)} ZEC quay lại, về một địa chỉ công khai` : ""),
    ],
    payouts
      ? [
          "BNB Chain",
          dollars,
          payouts > 1
            ? `tới một địa chỉ trong ${payouts} lần, vài phút sau mỗi lần trả`
            : "tới một địa chỉ, vài phút sau",
        ]
      : ["BNB Chain", "", "Chưa có gì."],
    [
      "Không ai thấy",
      "",
      sealed
        ? "mức cắt, việc bạn có đặt lệnh, và lần bán ở giữa"
        : "mức cắt, và việc bạn có đặt lệnh",
    ],
  ],
  outsideNote: (sealed, kept, told) =>
    [
      "Ai so số lượng và thời điểm vẫn có thể nối hai khoản này.",
      sealed ? "Người vận hành NEAR xem được sổ kín." : "Giao dịch đổi vẫn công khai trên NEAR.",
      !kept
        ? "Người chạy máy chủ này đọc được lệnh."
        : told
          ? "Lệnh nằm trong trình duyệt này; máy chủ thấy số lượng và các địa chỉ, không thấy mức cắt."
          : "Lệnh nằm trong trình duyệt này; máy chủ không được báo gì.",
    ].join(" "),
  running: {
    practice: "Chạy thử",
    live: "Thật",
    wallet: "ZEC vẫn trong ví bạn",
    signing: "Chờ bạn ký",
    funding: "Chờ ZEC của bạn",
    watching: "Đang canh",
    returning: "Đang trả ZEC",
    done: "Đã xong",
    review: "Cần bạn xem",
  },
  reviewBody:
    "Có một bước chưa xong hoặc chưa chứng minh được. Không thử lại cho tới khi có người xem.",
  goesHome: (zec, to) => `${zec} ZEC đang về lại ${to}.`,
  wentHome: (zec, to) => `${zec} ZEC đã về lại ${to}.`,
  stop: "Dừng",
  drop: "Cho giá rơi",
  lift: "Cho giá lên",
  madeUp: "Giá giả định",
  armed: "lúc đặt lệnh",
  checking: (s, asks) => `Đã qua mức, ${s} giây nữa ${asks ? "hỏi bạn" : "bán"}`,
  stopLive: "Dừng và trả ZEC",
  stray: (address, to) =>
    `Nếu bạn đã trả vào ${address}, lần đổi đó vẫn chạy: đô về ${to}, hoặc ZEC quay lại với bạn.`,
  ending: "Đã dừng. Khoản đang trên đường vẫn về địa chỉ của bạn.",
  late: "Đã dừng. ZEC đến sau sẽ được gửi trả bạn.",
  keep: "Sao chép link riêng của lệnh này",
  scan: "Quét để trả",
  soldTitle: "Đã bán",
  newPlan: "Lệnh mới",
  sources: (n) => `${n} nguồn giá`,
  notWatching: "Không canh được",
  stopped: "Đã dừng",
  stale: (s) => `${s < 120 ? `${s} giây` : `${Math.round(s / 60)} phút`} chưa có giá`,
  ifHeld: (dollars, price) => `Nếu chưa bán: ${dollars} ở giá ${price}`,
  steps: {
    crossed: "Chạm mức",
    sold: "Đã bán",
    landed: "Tới BNB Chain",
    practiceLanded: "Đã nhận",
  },
  seconds: (n) => `${n} giây`,
  who: "Ai bán",
  byWallet: ["Tôi tự duyệt", "ZEC nằm yên trong ví bạn"],
  byWatcher: ["Bộ canh tự bán", "Chạy cả khi bạn ngủ"],
  walletRules: "ZEC ở lại trong ví. Khi giá chạm mức:",
  walletSteps: (zec, parts, into, address) => [
    "bạn duyệt ngay trên trang này, nên hãy để trang mở",
    parts > 1
      ? `bạn trả từng nấc vào một địa chỉ riêng, tổng cộng ${zec} ZEC`
      : `bạn trả ${zec} ZEC vào một địa chỉ dùng một lần`,
    `${into} về ${address}`,
  ],
  walletRisk: "Không bảo đảm đúng giá: Zcash cần vài phút để xác nhận, giá vẫn chạy.",
  until: (at) => `đến ${dayOf(at, "vi")}`,
  unwatched: (from, to) =>
    `Không ai canh lúc ${span(from, to, "vi")}: máy canh đã ngủ hoặc không có giá.`,
  keepOpen: "Trang này canh giá: đừng đóng trang, đừng để máy ngủ.",
  touchToRing: "Bấm một lần vào trang để trang được phép kêu.",
  mayDoze: "Tab để lâu có thể bị tắt, trừ khi được gửi thông báo.",
  pinTab: "Tab để lâu có thể bị tắt, hãy ghim tab này.",
  allowNotes: "Cho phép thông báo",
  keepAwake: "Giữ màn hình sáng",
  awake: "Đang giữ màn hình sáng",
  practiceSale: "Với ZEC thật, ví sẽ hỏi bạn trước.",
  checkWallet: "Ví đã được hỏi trả một lần. Hãy xem trong ví trước khi trả lại.",
  keepOpenDone: "Giá đã chạm mức của bạn. Hãy duyệt bán.",
  selling: "Đang bán",
  byHand: "Tự bán",
  send: (zec) => `Gửi ${zec} ZEC`,
  refundTo: "Nếu đổi không thành, ZEC trả về",
  sellNow: "Bán ngay",
  sellAgain: "Bán lại",
  signedByNear: "NEAR đã ký",
  copyProof: "Sao chép báo giá đã ký",
  failedSale:
    "NEAR báo lần đổi này thất bại và chưa trả ZEC lại. Nếu phải hỏi NEAR, báo giá có chữ ký của họ là bằng chứng của bạn.",
  refundedSale:
    "NEAR không hoàn tất được lần bán này và đã trả ZEC về địa chỉ nhận lại. Khi ZEC về tới ví, bạn bán lại được.",
  approve: "Duyệt bán",
  approveNoir: "Bán bằng NoirWallet",
  approveOther: "Trả từ ví khác",
  atLeast: (dollars, into) => `ít nhất ${dollars} ${into}, hoặc trả lại ZEC`,
  fresh: (s) => `còn hiệu lực ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`,
  again: "Địa chỉ mới",
  sent: "Tôi đã gửi",
  notSent: "Tôi chưa gửi",
  looking: "Đang tìm khoản trả của bạn",
  onItsWay: "Đang trên đường",
  soFar: (spent, usual) =>
    spent <= usual ? `, ${spent} trên khoảng ${usual} phút` : `, đã ${spent} phút`,
  minutes: (n) => `khoảng ${n} phút`,
  askTitle: "Duyệt bán",
  address: "Ví nhận tiền",
  addressHint: "0x… trên BNB Chain, nên dùng ví mới",
  returnTo: "ZEC trả lại về ví",
  returnHint: "t1… NEAR chỉ gửi được loại này",
  homeFromNoir: "Lấy địa chỉ ZEC từ NoirWallet",
  dollarsFromNoir: "Lấy địa chỉ BNB từ NoirWallet",
  allInNoir: "Lấy hết số trong NoirWallet",
  walletHolds: (most, zec) =>
    most !== "0"
      ? `NoirWallet gửi được ${most} ZEC sau khi trừ phí. Lệnh này cần ${zec}.`
      : `NoirWallet chưa có ZEC ẩn danh để gửi. Lệnh này cần ${zec}.`,
  useAmount: (zec) => `Dùng ${zec} ZEC`,
  sellPart: (zec) => `Bán ${zec} ZEC`,
  shield: "Cất lại vào phần ẩn danh",
  shielded: "NoirWallet đang cất lại.",
  lookInNoir: "Xem trong NoirWallet đã xong chưa.",
  rules: "Bạn ký một lần. Bộ canh chỉ làm được đúng những việc này:",
  ruleSell: (zec, into) => `bán tối đa ${zec} ZEC lấy ${into}`,
  rulePay: (address) => `trả đô về ${address}`,
  ruleReturn: "gửi ZEC chưa bán về lại cho bạn",
  ruleUntil: (date) => `đến ${date}`,
  next: "Tiếp tục",
  nearSays: "NEAR mô tả điều bạn sắp ký",
  sign: "Ký bằng passkey",
  signing: "Đang chờ passkey",
  risk: "NEAR Agent API còn là bản thử nghiệm. Bạn có thể mất hết số tiền gửi vào. Lệnh cắt lỗ không bảo đảm đúng giá.",
  accept: "Tôi hiểu",
  deposit: "Gửi ZEC vào đây",
  depositRest: "Gửi phần còn lại vào đây",
  partCame: (got, all) =>
    `Đã tới ${got} trong ${all} ZEC và đang được canh. Đây là địa chỉ mới, vì mỗi địa chỉ chỉ nhận một lần.`,
  depositBody: (zec) => `${zec} ZEC, từ số dư ẩn danh`,
  pay: "Trả bằng NoirWallet",
  openWallet: "Mở ví",
  copy: "Sao chép",
  copied: "Đã sao chép",
  unsupported: "Trình duyệt này không có passkey.",
  verify: "Xem trên BscScan",
  confirmed: (block) => `Đã đọc lại từ khối ${block}`,
  errors: {
    no_storage:
      "Trình duyệt này không lưu gì cho trang, nên lệnh sẽ mất. Hãy cho phép lưu dữ liệu trang trước.",
    already_armed: "Trình duyệt này đang có một lệnh. Hãy dừng lệnh đó trước.",
    no_price: "Chưa có giá đáng tin. Thử lại sau giây lát.",
    no_partner_key: "Máy chủ này chỉ chạy thử được.",
    no_address: "Thêm địa chỉ BNB Chain.",
    address_invalid: "Đây không phải địa chỉ BNB Chain.",
    address_checksum: "Địa chỉ này sai một ký tự.",
    address_contract: "Đây là hợp đồng của chính token. Gửi vào là mất.",
    return_invalid: "Đây không phải địa chỉ Zcash mạng chính.",
    return_shielded:
      "NEAR chỉ gửi ZEC tới địa chỉ công khai (t1…). Ví của bạn có thể ẩn danh lại sau.",
    route_refused: "Lúc này NEAR không nhận số lượng này, hoặc không nhận địa chỉ này.",
    no_quote: "Chưa có báo giá. Thử lại sau giây lát.",
    thin_market: "Báo giá thấp hơn thị trường nhiều. Thử lại sau giây lát.",
    nothing_to_pay: "Không còn gì để trả nữa.",
    not_signed:
      "Địa chỉ nhận về không có chữ ký của NEAR nên không hiện ra. Hãy thử lại sau giây lát.",
    signature_changed:
      "Lúc này chữ ký của NEAR không khớp, nên trang sẽ không bán giúp bạn được. Chưa đặt lệnh nào.",
    old_browser: "Trình duyệt này quá cũ, không kiểm được chữ ký của NEAR. Hãy cập nhật trước.",
    clock_wrong: "Đồng hồ của thiết bị này đang sai. Hãy chỉnh lại trước.",
    refunded: "ZEC đã quay lại",
    swap_failed: "Đổi thất bại",
    payment_seen: "Đã thấy khoản trả của bạn. Tiền đang trên đường.",
    payment_lost:
      "Ví đã gửi nhưng khoản trả không lên được chuỗi. Hãy xem trong ví trước khi trả lại.",
    payment_not_seen: "Chưa thấy khoản trả nào. Nếu bạn chưa gửi, hãy duyệt lại.",
    incomplete_deposit: "ZEC tới ít hơn mức cần. NEAR sẽ trả lại.",
    slow_down: "Thử quá nhiều lần. Chờ một phút.",
    not_found: "Lệnh này không còn trên máy chủ.",
    passkey_cancelled: "Chưa ký gì cả.",
    wallet_cancelled: "NoirWallet chưa gửi gì.",
    wallet_late: "NoirWallet tự đóng cửa sổ sau 2 phút không ai duyệt. Chưa gửi gì.",
    wallet_updated: "NoirWallet vừa tự cập nhật. Bấm lần nữa để nối lại.",
    wallet_change:
      "Phần ZEC còn lại sau lần trả trước đang chờ xác nhận. Thử lại sau chừng 4 phút.",
    wallet_short: "NoirWallet không đủ ZEC cho lần bán này và phí. Chưa gửi gì.",
    wallet_busy: "NoirWallet đang đồng bộ và chưa gửi gì. Thử lại sau giây lát.",
    wallet_silent: "NoirWallet chưa cho biết đang có bao nhiêu. Mở ví, chờ đồng bộ rồi thử lại.",
    wallet_empty: "NoirWallet chưa có ZEC ẩn danh để gửi.",
    other: "Không thực hiện được. Chưa có gì được gửi đi.",
  },
};

export const WORDS: Record<Locale, Words> = { en, vi };

const money = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const price = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const formatMoney = (value: number) => (Math.abs(value) < 100 ? price : money).format(value);
export const formatPrice = (value: number) => (value >= 1000 ? money : price).format(value);
/** A gain or a loss, always with its sign. */
export const formatGain = (value: number, into: string) =>
  `${value >= 0 ? "+" : "−"}${formatMoney(Math.abs(value))} ${into}`;
export const formatZec = (value: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(value);
