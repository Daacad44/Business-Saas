"use client";

import { useTranslations } from "next-intl";
import * as React from "react";
import { StatCard } from "@/components/ui/stat-card";
import { TabPanel, Tabs } from "@/components/ui/tabs";
import { useIntegrationOverview } from "../hooks";
import { ApiKeysPanel } from "./api-keys-panel";
import { ProvidersPanel } from "./providers-panel";
import { WebhooksPanel } from "./webhooks-panel";

const TABS = ["providers", "webhooks", "api-keys"] as const;
type Tab = (typeof TABS)[number];

function Overview() {
  const t = useTranslations("integrations");
  const data = useIntegrationOverview().data;
  const paid = data?.paymentRequests.SUCCEEDED ?? 0;
  const failed = data?.paymentRequests.FAILED ?? 0;
  const unclear = data?.paymentRequests.UNKNOWN ?? 0;
  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <StatCard label={t("stat.paid")} value={String(paid)} />
      <StatCard label={t("stat.needsChecking")} value={String(unclear + failed)} />
      <StatCard
        label={t("stat.webhooks")}
        value={`${data?.webhookDeliveries.succeeded ?? 0} / ${(data?.webhookDeliveries.failed ?? 0) + (data?.webhookDeliveries.dead ?? 0)}`}
      />
      <StatCard label={t("stat.apiRequests")} value={String(data?.apiRequests ?? 0)} />
    </div>
  );
}

export function IntegrationsPage({ initialTab }: { initialTab?: string }) {
  const t = useTranslations("integrations");
  const [tab, setTab] = React.useState<Tab>(TABS.includes(initialTab as Tab) ? (initialTab as Tab) : "providers");
  return (
    <div>
      <h1 className="page-title">{t("title")}</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted">{t("description")}</p>
      <div className="mt-6">
        <Overview />
        <p className="mt-2 text-xs text-muted">{t("statsNote")}</p>
      </div>
      <Tabs
        className="mt-6"
        label={t("title")}
        value={tab}
        onValueChange={(value) => setTab(value as Tab)}
        items={TABS.map((value) => ({ value, label: t(`tab.${value}`) }))}
      />
      <div className="mt-6">
        <TabPanel value="providers" activeValue={tab}>
          {tab === "providers" ? <ProvidersPanel /> : null}
        </TabPanel>
        <TabPanel value="webhooks" activeValue={tab}>
          {tab === "webhooks" ? <WebhooksPanel /> : null}
        </TabPanel>
        <TabPanel value="api-keys" activeValue={tab}>
          {tab === "api-keys" ? <ApiKeysPanel /> : null}
        </TabPanel>
      </div>
    </div>
  );
}
