import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as importsApi from "./api";

/** What an import adds, so those lists show it at once. */
const AFFECTS: Record<importsApi.ImportEntity, string[][]> = {
  products: [["inventory"], ["overview"]],
  openingStock: [["inventory"], ["overview"]],
  customers: [["customers"], ["overview"]],
  suppliers: [["purchases", "suppliers"]],
  categories: [["inventory", "categories"]],
};

export function useImportEntities() {
  return useQuery({ queryKey: ["imports", "entities"], queryFn: importsApi.listImportEntities });
}

export function useImportHistory(page: number) {
  return useQuery({
    queryKey: ["imports", "history", page],
    queryFn: () => importsApi.listImports(page),
    placeholderData: (previous) => previous,
  });
}

export function usePreviewImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ entity, file }: { entity: importsApi.ImportEntity; file: File }) =>
      importsApi.previewImport(entity, file),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["imports", "history"] }),
  });
}

export function useCommitImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (job: importsApi.ImportJob) => importsApi.commitImport(job.id),
    onSuccess: async (job) => {
      await queryClient.invalidateQueries({ queryKey: ["imports", "history"] });
      if (job.status === "IMPORTED") {
        await Promise.all(AFFECTS[job.entity].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      }
    },
  });
}
