"use client";

import type { CustomerSummary } from "@daljir/types";
import { ExternalLink, Mail, MapPin, Pencil, Phone } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { formatMoney } from "@/lib/format";

/** A customer at a glance: how to reach them and where their account stands. */
export function CustomerPanel({
  customer,
  groupName,
  onClose,
  onEdit,
}: {
  customer: CustomerSummary;
  groupName?: string;
  onClose: () => void;
  onEdit?: () => void;
}) {
  const t = useTranslations("customers");
  const tp = useTranslations("customerPanel");
  const tc = useTranslations("common");
  const owes = Number(customer.currentBalance) > 0;
  const contacts = [
    customer.phone ? { icon: Phone, label: customer.phone, href: `tel:${customer.phone.replace(/\s+/g, "")}` } : null,
    customer.email ? { icon: Mail, label: customer.email, href: `mailto:${customer.email}` } : null,
    customer.address ? { icon: MapPin, label: customer.address, href: null } : null,
  ].filter((value): value is NonNullable<typeof value> => value !== null);
  return (
    <SidePanel title={tp("title")} open onClose={onClose}>
      <div className="flex items-center gap-4">
        <Avatar name={customer.fullName} size="xl" />
        <div className="min-w-0">
          <p className="truncate font-display text-xl font-bold">{customer.fullName}</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            <Badge variant={customer.status === "ACTIVE" ? "success" : "neutral"}>
              {customer.status === "ACTIVE" ? t("statusActive") : t("statusArchived")}
            </Badge>
            {groupName ? <Badge variant="violet">{groupName}</Badge> : null}
          </div>
        </div>
      </div>
      {contacts.length ? (
        <ul className="mt-4 grid gap-2">
          {contacts.map((contact) => {
            const content = (
              <>
                <contact.icon className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
                <span className="truncate">{contact.label}</span>
              </>
            );
            return (
              <li key={contact.label}>
                {contact.href ? (
                  <a
                    href={contact.href}
                    className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-sm hover:border-brand/40 hover:bg-canvas"
                  >
                    {content}
                  </a>
                ) : (
                  <span className="flex items-center gap-3 rounded-xl border border-line px-3 py-2.5 text-sm">
                    {content}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-line p-3">
          <p className="text-xs text-muted">{t("currentBalance")}</p>
          <p
            className={
              owes ? "mt-1 font-display text-lg font-bold text-red-600" : "mt-1 font-display text-lg font-bold"
            }
          >
            {formatMoney(customer.currentBalance)}
          </p>
        </div>
        <div className="rounded-xl border border-line p-3">
          <p className="text-xs text-muted">{t("creditLimit")}</p>
          <p className="mt-1 font-display text-lg font-bold">{formatMoney(customer.creditLimit)}</p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        {onEdit ? (
          <Button variant="secondary" className="flex-1" onClick={onEdit}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {tc("edit")}
          </Button>
        ) : null}
        <Link href={`/customers/${customer.id}`} className="flex-1">
          <Button className="w-full">
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {tp("open")}
          </Button>
        </Link>
      </div>
    </SidePanel>
  );
}
