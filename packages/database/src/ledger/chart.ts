import type { LedgerAccountType, PaymentAccountType, PaymentMethod, Prisma, PrismaClient } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Accounts the posting engine needs. Each has a fixed `systemKey`; the
 * business may rename it or change its code, never delete it.
 */
export const SYSTEM_ACCOUNTS = [
  { key: "CASH", code: "1000", name: "Cash on hand", type: "ASSET" },
  { key: "BANK", code: "1010", name: "Bank", type: "ASSET" },
  { key: "MOBILE_MONEY", code: "1020", name: "Mobile money", type: "ASSET" },
  { key: "ACCOUNTS_RECEIVABLE", code: "1100", name: "Accounts receivable", type: "ASSET" },
  { key: "INVENTORY", code: "1200", name: "Inventory", type: "ASSET" },
  { key: "INPUT_TAX", code: "1300", name: "Tax paid on purchases", type: "ASSET" },
  { key: "ACCOUNTS_PAYABLE", code: "2000", name: "Accounts payable", type: "LIABILITY" },
  { key: "TAX_PAYABLE", code: "2100", name: "Tax payable", type: "LIABILITY" },
  { key: "OWNER_EQUITY", code: "3000", name: "Owner's equity", type: "EQUITY" },
  { key: "OPENING_BALANCE", code: "3100", name: "Opening balances", type: "EQUITY" },
  { key: "RETAINED_EARNINGS", code: "3200", name: "Retained earnings", type: "EQUITY" },
  { key: "SALES", code: "4000", name: "Sales", type: "INCOME" },
  { key: "SALES_RETURNS", code: "4100", name: "Sales returns and allowances", type: "INCOME" },
  { key: "INVENTORY_GAIN", code: "4200", name: "Inventory gains", type: "INCOME" },
  { key: "COGS", code: "5000", name: "Cost of goods sold", type: "EXPENSE" },
  { key: "INVENTORY_LOSS", code: "5100", name: "Inventory losses", type: "EXPENSE" },
  { key: "PURCHASE_VARIANCE", code: "5200", name: "Purchase price differences", type: "EXPENSE" },
  { key: "CASH_OVER_SHORT", code: "5300", name: "Cash over and short", type: "EXPENSE" },
  { key: "GENERAL_EXPENSES", code: "6000", name: "General expenses", type: "EXPENSE" },
] as const satisfies ReadonlyArray<{ key: string; code: string; name: string; type: LedgerAccountType }>;

export type SystemAccountKey = (typeof SYSTEM_ACCOUNTS)[number]["key"];

const DEFAULT_PAYMENT_ACCOUNTS: Array<{
  name: string;
  type: PaymentAccountType;
  account: SystemAccountKey;
  methods: PaymentMethod[];
}> = [
  { name: "Cash box", type: "CASH", account: "CASH", methods: ["CASH", "OTHER"] },
  { name: "Bank account", type: "BANK", account: "BANK", methods: ["BANK_TRANSFER", "CARD"] },
  {
    name: "Mobile money",
    type: "MOBILE_MONEY",
    account: "MOBILE_MONEY",
    methods: ["EVC_PLUS", "ZAAD", "SAHAL", "MOBILE_MONEY"],
  },
];

/**
 * Creates any missing system account and the default cash, bank and mobile
 * money accounts. Safe to call any number of times.
 */
export async function ensureLedger(db: Db, businessId: string) {
  const existing = await db.ledgerAccount.findMany({ where: { businessId }, select: { systemKey: true, code: true } });
  const keys = new Set(existing.map((row) => row.systemKey));
  const codes = new Set(existing.map((row) => row.code));
  const missing = SYSTEM_ACCOUNTS.filter((account) => !keys.has(account.key));
  if (missing.length > 0) {
    await db.ledgerAccount.createMany({
      data: missing.map((account) => ({
        businessId,
        systemKey: account.key,
        // A business may already use the code for its own account.
        code: codes.has(account.code) ? `${account.code}-SYS` : account.code,
        name: account.name,
        type: account.type,
      })),
      skipDuplicates: true,
    });
  }
  const hasPaymentAccounts = await db.paymentAccount.count({ where: { businessId } });
  if (hasPaymentAccounts === 0) {
    const accounts = await systemAccounts(db, businessId);
    await db.paymentAccount.createMany({
      data: DEFAULT_PAYMENT_ACCOUNTS.map((row) => ({
        businessId,
        name: row.name,
        type: row.type,
        accountId: accounts[row.account],
        methods: row.methods,
      })),
      skipDuplicates: true,
    });
  }
}

/** systemKey -> account id, for the business. */
export async function systemAccounts(db: Db, businessId: string): Promise<Record<SystemAccountKey, string>> {
  const rows = await db.ledgerAccount.findMany({
    where: { businessId, systemKey: { not: null } },
    select: { id: true, systemKey: true },
  });
  const map = Object.fromEntries(rows.map((row) => [row.systemKey, row.id])) as Record<SystemAccountKey, string>;
  for (const account of SYSTEM_ACCOUNTS) {
    if (!map[account.key]) throw new Error(`Ledger is missing the ${account.key} account`);
  }
  return map;
}

/** The ledger account a payment method lands in: its payment account's, else cash. */
export async function paymentMethodAccounts(db: Db, businessId: string, fallback: string) {
  const accounts = await db.paymentAccount.findMany({
    where: { businessId, status: "ACTIVE" },
    select: { accountId: true, methods: true },
    orderBy: { createdAt: "asc" },
  });
  return (method: PaymentMethod | null) => {
    if (!method) return fallback;
    return accounts.find((account) => account.methods.includes(method))?.accountId ?? fallback;
  };
}
