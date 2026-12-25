import { StatementPage } from "@/features/crm/components/statement-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StatementPage party="customers" id={id} />;
}
