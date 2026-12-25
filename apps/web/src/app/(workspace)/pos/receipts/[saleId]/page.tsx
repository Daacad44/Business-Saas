import { Suspense } from "react";
import { PosReceiptPage } from "@/features/pos/components/pos-receipt-page";

export default async function Page({ params }: { params: Promise<{ saleId: string }> }) {
  const { saleId } = await params;
  return (
    <Suspense>
      <PosReceiptPage saleId={saleId} />
    </Suspense>
  );
}
