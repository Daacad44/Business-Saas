import { IntegrationsPage } from "@/features/integrations/components/integrations-page";

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <IntegrationsPage initialTab={tab} />;
}
