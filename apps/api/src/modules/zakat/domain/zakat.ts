import { Prisma } from "@prisma/client";

/**
 * Business zakat, zakat al-tijarah (ADR-0020). On the zakat day:
 *
 *   zakatable = cash + trade stock + receivables expected to be paid + other zakatable assets
 *               − debts the business owes now (suppliers and others)
 *
 * Zakat is due when that reaches the nisab: the value of 85 g of gold, or 595 g of silver
 * for those who follow that opinion. It is 2.5% for a lunar (hijri) year, or 2.577% when the
 * business keeps its zakat on the solar year, so the longer year is accounted for. Fixed
 * assets (shop, equipment, vehicles) are not counted. The books supply the figures; the
 * owner makes the choices and takes them to a scholar where unsure.
 */

export const NISAB_GRAMS = { GOLD: new Prisma.Decimal(85), SILVER: new Prisma.Decimal(595) } as const;
export const ZAKAT_RATES = { LUNAR: new Prisma.Decimal("0.025"), SOLAR: new Prisma.Decimal("0.02577") } as const;

export type ZakatFigures = {
  cash: Prisma.Decimal;
  inventoryCost: Prisma.Decimal;
  inventorySelling: Prisma.Decimal;
  receivablesGood: Prisma.Decimal;
  receivablesDoubtful: Prisma.Decimal;
  payables: Prisma.Decimal;
};

export type ZakatChoices = {
  valuation: "COST" | "SELLING";
  nisabBasis: keyof typeof NISAB_GRAMS;
  metalPricePerGram: Prisma.Decimal;
  yearBasis: keyof typeof ZAKAT_RATES;
  includeDoubtful: boolean;
  otherAssets: Prisma.Decimal;
  otherLiabilities: Prisma.Decimal;
};

const ZERO = new Prisma.Decimal(0);

export function computeZakat(figures: ZakatFigures, choices: ZakatChoices) {
  const inventory = choices.valuation === "SELLING" ? figures.inventorySelling : figures.inventoryCost;
  const receivables = figures.receivablesGood.plus(choices.includeDoubtful ? figures.receivablesDoubtful : ZERO);
  const assets = figures.cash.plus(inventory).plus(receivables).plus(choices.otherAssets);
  const liabilities = figures.payables.plus(choices.otherLiabilities);
  const zakatableAmount = assets.minus(liabilities).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const nisabAmount = NISAB_GRAMS[choices.nisabBasis]
    .times(choices.metalPricePerGram)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const rate = ZAKAT_RATES[choices.yearBasis];
  const reachesNisab = zakatableAmount.gt(ZERO) && zakatableAmount.gte(nisabAmount);
  const zakatDue = reachesNisab ? zakatableAmount.times(rate).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP) : ZERO;
  return { inventory, receivables, assets, liabilities, zakatableAmount, nisabAmount, rate, reachesNisab, zakatDue };
}
