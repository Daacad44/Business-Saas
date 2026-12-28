"use client";

import type { AiMessageSummary, AiProposalSummary } from "@daljir/types";
import { Bot, Send, Sparkles, Trash2, User } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/format";
import { userFacingError } from "@/lib/form-resolver";
import { cn } from "@/lib/utils";
import { MorningBriefCard } from "./morning-brief-card";
import {
  useAssistantStatus,
  useConfirmProposal,
  useConversation,
  useConversations,
  useDeleteConversation,
  useRejectProposal,
  useSendMessage,
} from "../hooks";

type PurchaseOrderPayload = {
  supplierName: string;
  warehouseName: string;
  estimatedTotal: string;
  items: Array<{ name: string; quantity: number; unitCost: number }>;
};

function ProposalCard({ proposal }: { proposal: AiProposalSummary }) {
  const t = useTranslations("assistant");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const confirm = useConfirmProposal();
  const reject = useRejectProposal();
  const payload = proposal.payload as unknown as PurchaseOrderPayload;
  const pending = confirm.isPending || reject.isPending;

  async function run(action: "confirm" | "reject") {
    try {
      if (action === "confirm") await confirm.mutateAsync(proposal.id);
      else await reject.mutateAsync(proposal.id);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  return (
    <div className="mt-3 rounded-2xl border border-brand/30 bg-brand/5 p-4 text-sm" data-testid="proposal-card">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">{t("proposalTitle")}</p>
        <Badge
          variant={proposal.status === "CONFIRMED" ? "success" : proposal.status === "PROPOSED" ? "info" : "neutral"}
        >
          {t(`proposalStatus.${proposal.status}`)}
        </Badge>
      </div>
      <p className="mt-1 text-muted">
        {t("proposalSummary", { supplier: payload.supplierName, warehouse: payload.warehouseName })}
      </p>
      <ul className="mt-2 space-y-1">
        {payload.items.slice(0, 8).map((item) => (
          <li key={item.name} className="flex justify-between gap-4">
            <span>{item.name}</span>
            <span className="tabular-nums">
              {item.quantity} × {formatMoney(String(item.unitCost))}
            </span>
          </li>
        ))}
        {payload.items.length > 8 ? (
          <li className="text-muted">{t("moreItems", { count: payload.items.length - 8 })}</li>
        ) : null}
      </ul>
      <p className="mt-2 font-semibold">{t("estimatedTotal", { total: formatMoney(payload.estimatedTotal) })}</p>
      {proposal.status === "PROPOSED" ? (
        <>
          <p className="mt-2 text-xs text-muted">{t("confirmNote")}</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={() => run("confirm")} disabled={pending}>
              {t("confirm")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => run("reject")} disabled={pending}>
              {t("reject")}
            </Button>
          </div>
        </>
      ) : null}
      {proposal.status === "CONFIRMED" && proposal.resultRef ? (
        <Link className="mt-2 inline-block text-brand underline" href={`/purchase-orders/${proposal.resultRef}`}>
          {t("openDraft")}
        </Link>
      ) : null}
      {proposal.error ? <p className="mt-2 text-red-700">{proposal.error}</p> : null}
    </div>
  );
}

function Message({ message }: { message: AiMessageSummary }) {
  const t = useTranslations("assistant");
  const mine = message.role === "USER";
  return (
    <li className={cn("flex gap-3", mine ? "flex-row-reverse" : "")}>
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          mine ? "bg-navy text-white" : "bg-brand/10 text-brand",
        )}
        aria-hidden="true"
      >
        {mine ? <User className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
      </div>
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-4 py-3 text-sm",
          mine ? "bg-navy text-white" : "border border-line bg-paper",
        )}
      >
        <p className="whitespace-pre-wrap">{message.content}</p>
        {message.proposal ? <ProposalCard proposal={message.proposal} /> : null}
        {!mine && message.toolCalls.length ? (
          <p className="mt-2 text-xs text-muted">
            {t("usedTools", { tools: message.toolCalls.map((call) => t(`tool.${call.name}`)).join(", ") })}
          </p>
        ) : null}
      </div>
    </li>
  );
}

const SUGGESTIONS = ["salesToday", "trends", "reorder", "findings", "draftOrder"] as const;

export function AssistantPage() {
  const t = useTranslations("assistant");
  const tc = useTranslations("common");
  const locale = useLocale();
  const { toast } = useToast();
  const status = useAssistantStatus();
  const list = useConversations();
  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const conversation = useConversation(conversationId);
  const send = useSendMessage();
  const remove = useDeleteConversation();
  const [draft, setDraft] = React.useState("");
  const [pendingQuestion, setPendingQuestion] = React.useState<string | null>(null);
  const endRef = React.useRef<HTMLLIElement | null>(null);

  const messages = conversation.data?.messages ?? [];
  React.useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pendingQuestion]);

  async function submit(text: string) {
    const content = text.trim();
    if (!content || send.isPending) return;
    setPendingQuestion(content);
    setDraft("");
    try {
      const result = await send.mutateAsync({ conversationId, content, locale });
      setConversationId(result.conversation.id);
    } catch (err) {
      setDraft(content);
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    } finally {
      setPendingQuestion(null);
    }
  }

  async function deleteConversation(id: string) {
    try {
      await remove.mutateAsync(id);
      if (id === conversationId) setConversationId(null);
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-3">
        <Button className="w-full" variant="secondary" onClick={() => setConversationId(null)}>
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          {t("newConversation")}
        </Button>
        <nav aria-label={t("history")} className="space-y-1">
          {list.isLoading ? <Skeleton className="h-24 w-full" /> : null}
          {(list.data ?? []).map((row) => (
            <div
              key={row.id}
              className={cn("group flex items-center gap-1 rounded-xl", row.id === conversationId && "bg-paper")}
            >
              <button
                type="button"
                className="flex-1 truncate px-3 py-2 text-left text-sm"
                onClick={() => setConversationId(row.id)}
                aria-current={row.id === conversationId ? "true" : undefined}
              >
                {row.title}
              </button>
              <button
                type="button"
                aria-label={t("deleteConversation", { title: row.title })}
                className="p-2 text-muted opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100"
                onClick={() => deleteConversation(row.id)}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          ))}
        </nav>
        <div className="hidden lg:block">
          <MorningBriefCard />
        </div>
      </aside>

      <section className="flex min-h-[70vh] flex-col rounded-2xl border border-line bg-canvas">
        <header className="border-b border-line px-5 py-4">
          <h1 className="font-display text-2xl">{t("title")}</h1>
          <p className="text-xs text-muted">
            {status.data?.engine === "claude" ? t("engineClaude") : t("engineRules")} · {t("readOnlyNote")}
          </p>
        </header>
        <ol className="flex-1 space-y-4 overflow-y-auto p-5" aria-live="polite">
          {conversationId && conversation.isLoading ? <Skeleton className="h-24 w-full" /> : null}
          {!conversationId && !pendingQuestion ? (
            <li className="text-sm text-muted">
              <p>{t("intro")}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {SUGGESTIONS.map((key) => (
                  <Button key={key} size="sm" variant="secondary" onClick={() => submit(t(`suggestion.${key}`))}>
                    {t(`suggestion.${key}`)}
                  </Button>
                ))}
              </div>
            </li>
          ) : null}
          {messages.map((message) => (
            <Message key={message.id} message={message} />
          ))}
          {pendingQuestion ? (
            <>
              <Message
                message={{
                  id: "pending",
                  role: "USER",
                  content: pendingQuestion,
                  toolCalls: [],
                  engine: null,
                  proposal: null,
                  createdAt: "",
                }}
              />
              <li className="text-sm text-muted">{t("thinking")}</li>
            </>
          ) : null}
          <li ref={endRef} aria-hidden="true" />
        </ol>
        <form
          className="flex gap-2 border-t border-line p-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(draft);
          }}
        >
          <label htmlFor="assistant-input" className="sr-only">
            {t("ask")}
          </label>
          <input
            id="assistant-input"
            value={draft}
            maxLength={2000}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("placeholder")}
            className="h-11 flex-1 rounded-xl border border-line bg-paper px-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
          />
          <Button type="submit" disabled={!draft.trim() || send.isPending}>
            <Send className="h-4 w-4" aria-hidden="true" />
            {t("send")}
          </Button>
        </form>
      </section>
      {/* Phones: the conversation comes first, the brief settings below it. */}
      <div className="lg:hidden">
        <MorningBriefCard />
      </div>
    </div>
  );
}
