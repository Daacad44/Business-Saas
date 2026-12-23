import { StockCountDetailPage } from "@/features/inventory/components/stock-count-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StockCountDetailPage id={id} />;
}
