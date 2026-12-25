import { PurchaseRequestDetailPage } from "@/features/procurement/components/purchase-request-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PurchaseRequestDetailPage id={id} />;
}
