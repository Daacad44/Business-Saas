"use client";

import type { BrandSummary } from "@daljir/types";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { TextareaField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useBrands, useCreateBrand, useUpdateBrand } from "@/features/inventory/control-hooks";

function BrandFormModal({ open, onClose, brand }: { open: boolean; onClose: () => void; brand: BrandSummary | null }) {
  const t = useTranslations("brands");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const createBrand = useCreateBrand();
  const updateBrand = useUpdateBrand();
  // Mounted fresh each time it opens (see BrandsPage), so props seed the state once.
  const [name, setName] = React.useState(brand?.name ?? "");
  const [description, setDescription] = React.useState(brand?.description ?? "");
  const [error, setError] = React.useState<string>();
  const pending = createBrand.isPending || updateBrand.isPending;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError(t("nameRequired"));
      return;
    }
    try {
      if (brand) {
        await updateBrand.mutateAsync({
          id: brand.id,
          input: { name: name.trim(), description: description.trim() || null },
        });
        toast({ title: t("updated"), variant: "success" });
      } else {
        await createBrand.mutateAsync({ name: name.trim(), description: description.trim() || undefined });
        toast({ title: t("created"), variant: "success" });
      }
      onClose();
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={brand ? t("editTitle") : t("createTitle")}
      preventClose={pending}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>
            {tc("cancel")}
          </Button>
          <Button type="submit" form="brand-form" disabled={pending}>
            {brand ? tc("save") : tc("create")}
          </Button>
        </>
      }
    >
      <form id="brand-form" className="space-y-4" onSubmit={submit}>
        <TextField label={t("name")} required value={name} onChange={(e) => setName(e.target.value)} error={error} />
        <TextareaField label={t("description")} value={description} onChange={(e) => setDescription(e.target.value)} />
      </form>
    </Modal>
  );
}

export function BrandsPage() {
  const t = useTranslations("brands");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canEdit = useHasPermission("inventory.create");
  const brands = useBrands();
  const updateBrand = useUpdateBrand();
  const [formOpen, setFormOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<BrandSummary | null>(null);
  const [archiving, setArchiving] = React.useState<BrandSummary | null>(null);

  async function confirmArchive() {
    if (!archiving) return;
    try {
      await updateBrand.mutateAsync({ id: archiving.id, input: { status: "ARCHIVED" } });
      toast({ title: t("archived"), variant: "success" });
      setArchiving(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const columns: DataTableColumn<BrandSummary>[] = [
    { id: "name", header: t("name"), accessor: (row) => row.name },
    { id: "products", header: t("products"), accessor: (row) => row.productCount ?? 0 },
    {
      id: "status",
      header: t("status"),
      accessor: (row) => (
        <Badge variant={row.status === "ACTIVE" ? "success" : "neutral"}>
          {row.status === "ACTIVE" ? t("statusActive") : t("statusArchived")}
        </Badge>
      ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-4xl">{t("title")}</h1>
        {canEdit ? (
          <Button
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            {t("add")}
          </Button>
        ) : null}
      </div>
      <div className="mt-6">
        <DataTable
          caption={t("title")}
          columns={columns}
          data={brands.data ?? []}
          getRowId={(row) => row.id}
          isLoading={brands.isLoading}
          error={brands.isError ? userFacingError(brands.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => brands.refetch()}
          emptyTitle={t("empty")}
          emptyDescription={t("emptyDescription")}
          rowActions={
            canEdit
              ? (row) => (
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(row);
                        setFormOpen(true);
                      }}
                    >
                      {tc("edit")}
                    </Button>
                    {row.status === "ACTIVE" ? (
                      <Button size="sm" variant="ghost" onClick={() => setArchiving(row)}>
                        {t("archive")}
                      </Button>
                    ) : null}
                  </div>
                )
              : undefined
          }
        />
      </div>
      {formOpen ? (
        <BrandFormModal key={editing?.id ?? "new"} open onClose={() => setFormOpen(false)} brand={editing} />
      ) : null}
      <ConfirmDialog
        open={Boolean(archiving)}
        onClose={() => setArchiving(null)}
        onConfirm={confirmArchive}
        title={t("archiveTitle")}
        description={t("archiveBody", { name: archiving?.name ?? "" })}
        pending={updateBrand.isPending}
      />
    </div>
  );
}
