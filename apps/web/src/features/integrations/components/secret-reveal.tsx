"use client";

import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

/** Shows a secret once, with a copy button and a warning that it will not be shown again. */
export function SecretReveal({ title, value, onClose }: { title: string; value: string; onClose: () => void }) {
  const t = useTranslations("integrations");
  const [copied, setCopied] = React.useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <Modal open onClose={onClose} title={title} footer={<Button onClick={onClose}>{t("savedIt")}</Button>}>
      <p className="text-sm text-muted">{t("shownOnce")}</p>
      <div className="mt-3 flex items-center gap-2">
        <code className="flex-1 break-all rounded-xl bg-canvas p-3 text-sm" data-testid="secret-value">
          {value}
        </code>
        <Button size="sm" variant="secondary" onClick={copy}>
          {copied ? t("copied") : t("copy")}
        </Button>
      </div>
    </Modal>
  );
}
