import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as intelligenceApi from "./api";

export const useInsights = (days: number) =>
  useQuery({ queryKey: ["intelligence", "insights", days], queryFn: () => intelligenceApi.insights(days) });
export const useForecast = (query: Parameters<typeof intelligenceApi.forecast>[0]) =>
  useQuery({
    queryKey: ["intelligence", "forecast", query],
    queryFn: () => intelligenceApi.forecast(query),
    placeholderData: (previous) => previous,
  });
export const useReorder = (query: Parameters<typeof intelligenceApi.reorder>[0]) =>
  useQuery({
    queryKey: ["intelligence", "reorder", query],
    queryFn: () => intelligenceApi.reorder(query),
    placeholderData: (previous) => previous,
  });
export const useFindings = (query: Parameters<typeof intelligenceApi.findings>[0]) =>
  useQuery({
    queryKey: ["intelligence", "findings", query],
    queryFn: () => intelligenceApi.findings(query),
    placeholderData: (previous) => previous,
  });

function useIntelligenceMutation<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  keys: string[][] = [["intelligence"]],
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(keys.map((key) => client.invalidateQueries({ queryKey: key })));
    },
  });
}

export const useCreateReorderOrder = () =>
  useIntelligenceMutation(intelligenceApi.createReorderOrder, [["intelligence"], ["purchases"]]);
export const useReviewFinding = () =>
  useIntelligenceMutation(({ id, ...body }: { id: string; status: "OPEN" | "DISMISSED" | "RESOLVED"; note?: string }) =>
    intelligenceApi.reviewFinding(id, body),
  );
export const useScanFindings = () => useIntelligenceMutation(intelligenceApi.scanFindings);

export const useAssistantStatus = () =>
  useQuery({ queryKey: ["assistant", "status"], queryFn: intelligenceApi.assistantStatus });
export const useConversations = () =>
  useQuery({ queryKey: ["assistant", "list"], queryFn: intelligenceApi.conversations });
export const useConversation = (id: string | null) =>
  useQuery({
    queryKey: ["assistant", "conversation", id],
    queryFn: () => intelligenceApi.conversation(id!),
    enabled: Boolean(id),
  });
export const useSendMessage = () =>
  useIntelligenceMutation(
    ({ conversationId, content, locale }: { conversationId: string | null; content: string; locale: string }) =>
      intelligenceApi.sendMessage(conversationId, content, locale),
    [["assistant"]],
  );
export const useDeleteConversation = () => useIntelligenceMutation(intelligenceApi.deleteConversation, [["assistant"]]);
export const useConfirmProposal = () =>
  useIntelligenceMutation(intelligenceApi.confirmProposal, [["assistant"], ["purchases"]]);
export const useRejectProposal = () => useIntelligenceMutation(intelligenceApi.rejectProposal, [["assistant"]]);
