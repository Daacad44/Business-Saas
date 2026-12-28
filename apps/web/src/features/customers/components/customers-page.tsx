"use client";

import type { CustomerSummary } from "@daljir/types";
import Link from "next/link";
import * as React from "react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { Pagination } from "@/components/ui/pagination";
import { SearchInput } from "@/components/ui/search-input";
import { SelectField } from "@/components/ui/form-field";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import { useCustomers } from "@/features/customers/hooks";
import { useListState } from "@/features/inventory/lib/list-state";
import { useCustomerGroups } from "@/features/crm/hooks";
import { CustomerFormModal } from "./customer-form-modal";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { CustomerPanel } from "./customer-panel";
import { ModuleKpis } from "@/features/overview/components/kpi-cards";
import { ImportButton } from "@/features/imports/components/import-button";
import { useOpenOnNew } from "@/lib/use-open-on-new";
import { TrustBadge } from "./trust";

interface Filters {
  type: string;
  status: string;
  groupId: string;
  [key: string]: string;
}

export function CustomersPage() {
  const t = useTranslations("customers");
  const tov = useTranslations("overview");
  const tc = useTranslations("common");
  const canCreate = useHasPermission("customers.create");
  const canUpdate = useHasPermission("customers.update");

  const { state, setPage, setPageSize, setSearch, setFilter, toggleSort } = useListState<Filters>(
    { type: "", status: "", groupId: "" },
    "createdAt",
  );

  const customers = useCustomers({
    page: state.page,
    pageSize: state.pageSize,
    search: state.search || undefined,
    type: state.filters.type || undefined,
    status: state.filters.status || undefined,
    groupId: state.filters.groupId || undefined,
    sortBy: state.sortBy,
    sortOrder: state.sortDirection,
  });

  const groups = useCustomerGroups();
  const [selected, setSelected] = React.useState<CustomerSummary | null>(null);
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingCustomer, setEditingCustomer] = React.useState<CustomerSummary | null>(null);

  function openCreate() {
    setEditingCustomer(null);
    setFormOpen(true);
  }

  useOpenOnNew(canCreate, openCreate);

  function openEdit(customer: CustomerSummary) {
    setEditingCustomer(customer);
    setFormOpen(true);
  }

  const columns: DataTableColumn<CustomerSummary>[] = [
    {
      id: "fullName",
      header: t("fullName"),
      sortable: true,
      accessor: (row) => (
        <div className="flex items-center gap-3">
          <Avatar name={row.fullName} size="md" />
          <Link
            href={`/customers/${row.id}`}
            onClick={(event) => event.stopPropagation()}
            className="font-semibold text-ink hover:underline"
          >
            {row.fullName}
          </Link>
        </div>
      ),
    },
    { id: "phone", header: t("phone"), accessor: (row) => row.phone ?? "—" },
    {
      id: "type",
      header: t("type"),
      accessor: (row) => (row.type === "BUSINESS" ? t("typeBusiness") : t("typeIndividual")),
    },
    {
      id: "currentBalance",
      header: t("currentBalance"),
      sortable: true,
      align: "end",
      accessor: (row) => (
        <span className={Number(row.currentBalance) > 0 ? "font-semibold text-red-600" : undefined}>
          {formatMoney(row.currentBalance)}
        </span>
      ),
    },
    {
      id: "creditLimit",
      header: t("creditLimit"),
      sortable: true,
      align: "end",
      accessor: (row) => formatMoney(row.creditLimit),
    },
    {
      id: "trust",
      header: t("trust.title"),
      align: "center",
      accessor: (row) => (row.trust ? <TrustBadge grade={row.trust.grade} score={row.trust.score} /> : "—"),
    },
    {
      id: "status",
      header: t("status"),
      align: "center",
      accessor: (row) => (
        <Badge variant={row.status === "ACTIVE" ? "success" : "neutral"}>
          {row.status === "ACTIVE" ? t("statusActive") : t("statusArchived")}
        </Badge>
      ),
    },
  ];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">{t("title")}</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">{tov("intro.customers")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ImportButton entity="customers" />
          {canCreate ? <Button onClick={openCreate}>{t("addCustomer")}</Button> : null}
        </div>
      </div>
      <ModuleKpis module="customers" className="mt-6" />

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <SearchInput
          value={state.search}
          onValueChange={setSearch}
          label={t("searchLabel")}
          placeholder={t("searchPlaceholder")}
          className="w-full max-w-sm"
        />
        <SelectField
          label={t("type")}
          wrapperClassName="w-44"
          value={state.filters.type}
          onChange={(event) => setFilter("type", event.target.value)}
        >
          <option value="">{t("allTypes")}</option>
          <option value="INDIVIDUAL">{t("typeIndividual")}</option>
          <option value="BUSINESS">{t("typeBusiness")}</option>
        </SelectField>
        <SelectField
          label={t("status")}
          wrapperClassName="w-40"
          value={state.filters.status}
          onChange={(event) => setFilter("status", event.target.value)}
        >
          <option value="">{t("allStatuses")}</option>
          <option value="ACTIVE">{t("statusActive")}</option>
          <option value="ARCHIVED">{t("statusArchived")}</option>
        </SelectField>
        <SelectField
          label={t("group")}
          wrapperClassName="w-44"
          value={state.filters.groupId}
          onChange={(event) => setFilter("groupId", event.target.value)}
        >
          <option value="">{t("allGroups")}</option>
          {(groups.data ?? []).map((group) => (
            <option key={group.id} value={group.id}>
              {group.name}
            </option>
          ))}
        </SelectField>
      </div>

      <div className={cn("mt-6 grid gap-4", selected && "xl:grid-cols-[minmax(0,1fr)_360px]")}>
        <div className="min-w-0">
          <DataTable
            onRowClick={(row) => setSelected(row)}
            caption={t("title")}
            columns={columns}
            data={customers.data?.data ?? []}
            getRowId={(row) => row.id}
            isLoading={customers.isLoading}
            error={customers.isError ? userFacingError(customers.error, tc("error"), tc("forbidden")) : undefined}
            onRetry={() => customers.refetch()}
            emptyTitle={t("empty")}
            emptyDescription={t("emptyDescription")}
            sortBy={state.sortBy}
            sortDirection={state.sortDirection}
            onSortChange={toggleSort}
            rowActions={
              canUpdate
                ? (row) => (
                    <Button size="sm" variant="ghost" onClick={() => openEdit(row)}>
                      {tc("edit")}
                    </Button>
                  )
                : undefined
            }
          />
        </div>
        {selected ? (
          <CustomerPanel
            customer={selected}
            groupName={(groups.data ?? []).find((group) => group.id === selected.groupId)?.name}
            onClose={() => setSelected(null)}
            onEdit={canUpdate ? () => openEdit(selected) : undefined}
          />
        ) : null}
      </div>

      {customers.data ? (
        <Pagination
          className="mt-4"
          page={customers.data.meta.page}
          pageSize={customers.data.meta.pageSize}
          totalItems={customers.data.meta.total}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      ) : null}

      <CustomerFormModal open={formOpen} onClose={() => setFormOpen(false)} customer={editingCustomer} />
    </div>
  );
}
