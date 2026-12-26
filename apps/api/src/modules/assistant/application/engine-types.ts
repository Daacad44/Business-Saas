export type ToolCall = { name: string; input: Record<string, unknown> };
export type Proposal = { kind: "PURCHASE_ORDER"; payload: Record<string, unknown>; estimatedTotal: string };
export type EngineResult = {
  text: string;
  toolCalls: ToolCall[];
  proposal: Proposal | null;
  engine: "claude" | "rules";
};
export type HistoryTurn = { role: "USER" | "ASSISTANT"; content: string };
export type Locale = "en" | "so";
