"use client";

import type { CustomerGroupSummary } from "@daljir/types";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { TextareaField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCreateCustomerGroup, useCustomerGroups, useUpdateCustomerGroup } from "../hooks";

function GroupModal({ group, onClose }: { group: CustomerGroupSummary | null; onClose: () => void }) {
  const t = useTranslations("customerGroups");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const create = useCreateCustomerGroup();
  const update = useUpdateCustomerGroup();
  const [name, setName] = React.useState(group?.name ?? "");
  const [description, setDescription] = React.useState(group?.description ?? "");
  const [error, setError] = React.useState<string>();
  const pending = create.isPending || update.isPending;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError(t("nameRequired"));
    try {
      if (group) await update.mutateAsync({ id: group.id, name: name.trim(), description: description.trim() || null });
      else await create.mutateAsync({ name: name.trim(), description: description.trim() || undefined });
      toast({ title: group ? t("updated") : t("created"), variant: "success" });
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={group ? t("editTitle") : t("add")}
      preventClose={pending}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="group-form" disabled={pending}>
            {group ? tc("save") : tc("create")}
          </Button>
        </>
      }
    >
      <form id="group-form" className="space-y-4" onSubmit={submit}>
        <TextField
          label={t("name")}
          required
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={error}
        />
        <TextareaField
          label={t("description")}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </form>
    </Modal>
  );
}

export function CustomerGroupsPage() {
  const t = useTranslations("customerGroups");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canEdit = useHasPermission("customers.update");
  const groups = useCustomerGroups(true);
  const update = useUpdateCustomerGroup();
  const [editing, setEditing] = React.useState<CustomerGroupSummary | null | undefined>(undefined);

  async function toggle(group: CustomerGroupSummary) {
    try {
      await update.mutateAsync({ id: group.id, status: group.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<CustomerGroupSummary>[] = [
    { id: "name", header: t("name"), accessor: (row) => row.name },
    { id: "description", header: t("description"), accessor: (row) => row.description ?? "—" },
    { id: "customers", header: t("customers"), align: "end", accessor: (row) => row.customerCount },
    {
      id: "status",
      header: t("status"),
      accessor: (row) => (
        <Badge variant={row.status === "ACTIVE" ? "success" : "neutral"}>
          {row.status === "ACTIVE" ? t("active") : t("archived")}
        </Badge>
      ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted">{t("description_")}</p>
        </div>
        {canEdit ? <Button onClick={() => setEditing(null)}>{t("add")}</Button> : null}
      </div>
      <div className="mt-6">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={groups.data ?? []}
          getRowId={(row) => row.id}
          isLoading={groups.isLoading}
          error={groups.isError ? userFacingError(groups.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => groups.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          rowActions={
            canEdit
              ? (row) => (
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(row)}>
                      {tc("edit")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={update.isPending} onClick={() => toggle(row)}>
                      {row.status === "ACTIVE" ? t("archive") : t("restore")}
                    </Button>
                  </div>
                )
              : undefined
          }
        />
      </div>
      {editing !== undefined ? <GroupModal group={editing} onClose={() => setEditing(undefined)} /> : null}
    </div>
  );
}
