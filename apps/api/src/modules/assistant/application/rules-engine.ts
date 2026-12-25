import type { TenantContext } from "../../../types/express.js";
import type { EngineResult, Locale, Proposal, ToolCall } from "./engine-types.js";
import { runTool, toolsFor, ToolDenied } from "./tools.js";

type Intent = "sales" | "trends" | "top" | "reorder" | "forecast" | "findings" | "receivables" | "propose";

const KEYWORDS: Array<[Intent, RegExp]> = [
  ["propose", /\b(create|make|draft|prepare|place)\b.*\b(purchase order|order)\b|\bdalbo\b|amar iibsi|samee dalab/i],
  [
    "reorder",
    /\b(reorder|re-order|restock|low stock|run(ning)? out|stock[- ]?out|out of stock)\b|dhammaanaya|kayd yar|ka dhammaan/i,
  ],
  ["forecast", /\b(forecast|predict|expect|next (week|month)|demand)\b|saadaal|filan/i],
  ["findings", /\b(anomal\w*|unusual|suspicious|fraud|strange|odd)\b|aan caadi ahayn|shaki/i],
  ["receivables", /\b(owe|owed|owing|debt|debts|receivable\w*|credit)\b|deyn|lagu leeyahay/i],
  ["top", /\b(top|best|most)\b.*\b(product|item|selling|seller)s?\b|ugu iib|alaabta ugu/i],
  ["trends", /\b(trend|compare|growth|grow|change|better|worse|insight\w*)\b|isbarbar|koror|hoos u dhac/i],
  [
    "sales",
    /\b(sales?|sold|revenue|takings|turnover|income|profit|summary|how (did|are) we do)\b|iib|dakhli|faa'iido|faaiido/i,
  ],
];

function detectIntents(text: string): Intent[] {
  const found = KEYWORDS.filter(([, pattern]) => pattern.test(text)).map(([intent]) => intent);
  return found.length ? [...new Set(found)].slice(0, 2) : [];
}

function detectPeriod(text: string) {
  if (/\btoday\b|maanta/i.test(text)) return "today";
  if (/\byesterday\b|shalay/i.test(text)) return "yesterday";
  if (/\bmonth\b|bisha/i.test(text)) return /\b30|last month\b/i.test(text) ? "last_30_days" : "this_month";
  if (/\b30 days\b/i.test(text)) return "last_30_days";
  return /\bweek\b|toddobaad|usbuuc/i.test(text) ? "last_7_days" : "today";
}

const L = {
  en: {
    denied: "You do not have permission to see that.",
    help: "I can tell you about sales, trends, best sellers, stock to reorder, demand forecasts, unusual activity and what customers owe. For example: “How were sales today?” or “What should I reorder?”",
    sales: (r: Record<string, string | number>) =>
      `Sales (${r.periodLabel}): ${r.netSales} net from ${r.sales} sale(s), average basket ${r.averageBasket}. Gross profit ${r.grossProfit}. Returns ${r.returns}.`,
    trends: (d: number, change: string | null, rising?: string, falling?: string) =>
      `Last ${d} days against the ${d} before: net sales ${change === null ? "had nothing to compare with" : `${Number(change) >= 0 ? "up" : "down"} ${Math.abs(Number(change))}%`}.` +
      (rising ? ` Rising most: ${rising}.` : "") +
      (falling ? ` Falling most: ${falling}.` : ""),
    top: (items: string) => (items ? `Best sellers: ${items}.` : "No sales in that period."),
    reorder: (count: number, items: string) =>
      count ? `${count} product(s) need attention. Most urgent: ${items}.` : "Nothing needs reordering right now.",
    forecast: (items: string, days: number) =>
      items ? `Expected over the next ${days} days: ${items}.` : "Not enough sales history to forecast yet.",
    findings: (open: number, items: string) =>
      open ? `${open} unusual thing(s) to review: ${items}.` : "Nothing unusual is waiting for review.",
    receivables: (r: Record<string, unknown>) =>
      `Customers owe ${r.outstanding} on ${r.openDebts} open debt(s); ${r.overdue} of it is overdue (${r.overdueDebts}).`,
    proposal: (supplier: string, warehouse: string, count: number, total: string) =>
      `I have prepared a draft purchase order to ${supplier} for ${warehouse}: ${count} product(s), about ${total}. Nothing is created until you press Confirm.`,
    noProposal: "Nothing needs ordering from a known supplier right now, so there is no order to prepare.",
    periods: {
      today: "today",
      yesterday: "yesterday",
      last_7_days: "last 7 days",
      last_30_days: "last 30 days",
      this_month: "this month",
    },
  },
  so: {
    denied: "Ma lihid oggolaansho aad ku aragto taas.",
    help: "Waxaan kaa warrami karaa iibka, isbeddellada, alaabta ugu iibka badan, alaabta la dalbanayo, saadaasha baahida, waxyaabaha aan caadiga ahayn iyo waxa macaamiishu ku leeyihiin. Tusaale: “Iibku sidee buu ahaa maanta?” ama “Maxaan dalbadaa?”",
    sales: (r: Record<string, string | number>) =>
      `Iibka (${r.periodLabel}): ${r.netSales} saafi ah oo ka yimid ${r.sales} iib, celcelis ${r.averageBasket}. Faa'iido guud ${r.grossProfit}. Celin ${r.returns}.`,
    trends: (d: number, change: string | null, rising?: string, falling?: string) =>
      `${d}-da maalmood ee u dambeeyay iyo ${d}-dii ka horreeyay: iibka saafiga ah ${change === null ? "lama helin wax la barbar dhigo" : `${Number(change) >= 0 ? "wuu kordhay" : "wuu dhacay"} ${Math.abs(Number(change))}%`}.` +
      (rising ? ` Kuwa ugu koray: ${rising}.` : "") +
      (falling ? ` Kuwa ugu dhacay: ${falling}.` : ""),
    top: (items: string) => (items ? `Alaabta ugu iibka badan: ${items}.` : "Muddadaas iib ma jirin."),
    reorder: (count: number, items: string) =>
      count
        ? `${count} alaab ayaa u baahan fiiro. Kuwa ugu degdegsan: ${items}.`
        : "Hadda wax u baahan in la dalbado ma jiraan.",
    forecast: (items: string, days: number) =>
      items
        ? `Waxa la filayo ${days}-ka maalmood ee soo socda: ${items}.`
        : "Weli taariikh iib oo ku filan ma jirto oo lagu saadaaliyo.",
    findings: (open: number, items: string) =>
      open
        ? `${open} wax aan caadi ahayn ayaa sugaya dib-u-eegis: ${items}.`
        : "Wax aan caadi ahayn oo sugaya ma jiraan.",
    receivables: (r: Record<string, unknown>) =>
      `Macaamiishu waxay ku leeyihiin ${r.outstanding} oo ah ${r.openDebts} deyn oo furan; ${r.overdue} waa dib u dhac (${r.overdueDebts}).`,
    proposal: (supplier: string, warehouse: string, count: number, total: string) =>
      `Waxaan u diyaariyay qabyo dalab iibsi oo loo dirayo ${supplier} ee ${warehouse}: ${count} alaab, qiyaastii ${total}. Waxba lama abuurayo ilaa aad riixdo Xaqiiji.`,
    noProposal:
      "Hadda wax u baahan in laga dalbado alaab-qeybiye la yaqaan ma jiraan, sidaa darteed dalab lama diyaarin.",
    periods: {
      today: "maanta",
      yesterday: "shalay",
      last_7_days: "7-dii maalmood ee u dambeeyay",
      last_30_days: "30-kii maalmood ee u dambeeyay",
      this_month: "bishan",
    },
  },
};

/**
 * The assistant without a language model: recognises the common questions
 * (in English and Somali) and answers from the same read-only tools. Always
 * available, and the fallback when the model cannot be reached.
 */
export async function rulesEngine(args: {
  tenant: TenantContext;
  userId: string;
  text: string;
  locale: Locale;
  currency: string;
}): Promise<EngineResult> {
  const words = L[args.locale];
  const money = (value: unknown) =>
    `${args.currency} ${Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const intents = detectIntents(args.text);
  const toolCalls: ToolCall[] = [];
  let proposal: Proposal | null = null;
  const parts: string[] = [];
  const available = new Set(toolsFor(args.tenant).map((tool) => tool.name));

  async function call(name: string, input: Record<string, unknown>) {
    if (!available.has(name)) throw new ToolDenied(name);
    toolCalls.push({ name, input });
    return runTool({ tenant: args.tenant, userId: args.userId }, name, input) as Promise<Record<string, unknown>>;
  }

  for (const intent of intents) {
    try {
      if (intent === "sales") {
        const chosen = detectPeriod(args.text);
        const r = (await call("sales_summary", { period: chosen })) as Record<string, string | number>;
        parts.push(
          words.sales({
            ...r,
            periodLabel: words.periods[chosen as keyof typeof words.periods],
            netSales: money(r.netSales),
            averageBasket: money(r.averageBasket),
            grossProfit: money(r.grossProfit),
            returns: money(r.returns),
          }),
        );
      } else if (intent === "trends") {
        const days = /\bmonth|30\b|bisha/i.test(args.text) ? 30 : 7;
        const r = (await call("sales_trends", { days })) as {
          changePercent: { netRevenue: string | null };
          rising: Array<{ name: string; change: string }>;
          falling: Array<{ name: string; change: string }>;
        };
        parts.push(
          words.trends(
            days,
            r.changePercent.netRevenue,
            r.rising[0] ? `${r.rising[0].name} (+${money(r.rising[0].change)})` : undefined,
            r.falling[0] ? `${r.falling[0].name} (${money(r.falling[0].change)})` : undefined,
          ),
        );
      } else if (intent === "top") {
        const r = (await call("top_products", { period: detectPeriod(args.text), limit: 5 })) as {
          products: Array<{ name: string; quantity: number; revenue: string }>;
        };
        parts.push(words.top(r.products.map((p) => `${p.name} (${p.quantity}, ${money(p.revenue)})`).join("; ")));
      } else if (intent === "reorder") {
        const r = (await call("reorder_advice", { limit: 5 })) as {
          count: number;
          items: Array<{ product: string; warehouse: string; suggestedQuantity: number; daysOfCover: number | null }>;
        };
        parts.push(
          words.reorder(
            r.count,
            r.items
              .map(
                (item) =>
                  `${item.product} @ ${item.warehouse}: ${item.suggestedQuantity}${item.daysOfCover !== null ? ` (${item.daysOfCover}d)` : ""}`,
              )
              .join("; "),
          ),
        );
      } else if (intent === "forecast") {
        const product = args.text.match(/(?:for|of|ee)\s+([\p{L}\d][\p{L}\d\s-]{1,40})\??$/iu)?.[1]?.trim();
        const r = (await call("demand_forecast", { product, horizonDays: 14 })) as {
          horizonDays: number;
          products: Array<{ name: string; total: number; confidence: string }>;
        };
        parts.push(
          words.forecast(
            r.products
              .slice(0, 5)
              .map((p) => `${p.name} ≈ ${p.total} (${p.confidence})`)
              .join("; "),
            r.horizonDays,
          ),
        );
      } else if (intent === "findings") {
        const r = (await call("open_findings", { limit: 5 })) as {
          open: number;
          findings: Array<{ kind: string; day: string; branch: string | null }>;
        };
        parts.push(
          words.findings(
            r.open,
            r.findings.map((f) => `${f.kind} ${f.day}${f.branch ? ` (${f.branch})` : ""}`).join("; "),
          ),
        );
      } else if (intent === "receivables") {
        const r = await call("receivables_summary", {});
        parts.push(words.receivables({ ...r, outstanding: money(r.outstanding), overdue: money(r.overdue) }));
      } else if (intent === "propose") {
        const r = (await call("propose_purchase_order", {})) as { proposal: Proposal | null };
        if (r.proposal) {
          proposal = r.proposal;
          const payload = r.proposal.payload as { supplierName: string; warehouseName: string; items: unknown[] };
          parts.push(
            words.proposal(
              payload.supplierName,
              payload.warehouseName,
              payload.items.length,
              money(r.proposal.estimatedTotal),
            ),
          );
        } else {
          parts.push(words.noProposal);
        }
      }
    } catch (error) {
      if (error instanceof ToolDenied) parts.push(words.denied);
      else throw error;
    }
  }
  return { text: parts.length ? parts.join("\n\n") : words.help, toolCalls, proposal, engine: "rules" };
}
