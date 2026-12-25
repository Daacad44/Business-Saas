import { JournalDetailPage } from "@/features/accounting/components/journal-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JournalDetailPage entryId={id} />;
}
