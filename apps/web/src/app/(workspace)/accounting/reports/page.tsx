import { FinancialReportsPage } from "@/features/accounting/components/financial-reports-page";

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <FinancialReportsPage initialTab={tab} />;
}
