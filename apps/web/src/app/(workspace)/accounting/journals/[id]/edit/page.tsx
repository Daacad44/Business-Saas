import { JournalFormPage } from "@/features/accounting/components/journal-form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JournalFormPage entryId={id} />;
}
