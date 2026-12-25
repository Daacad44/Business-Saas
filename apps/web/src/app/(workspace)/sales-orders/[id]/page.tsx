import { SalesOrderDetailPage } from "@/features/sales-orders/components/sales-order-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SalesOrderDetailPage id={id} />;
}
