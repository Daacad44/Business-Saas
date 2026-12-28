import type { MessageDeliveryStatus, NotificationChannel } from "@prisma/client";

export type ChannelSendInput = {
  businessId: string;
  to: string;
  subject?: string | null;
  content: string;
  /** Email only: an HTML version of `content`. */
  html?: string | null;
};

export type ChannelSendResult = {
  status: MessageDeliveryStatus;
  providerMessageId?: string | null;
  errorMessage?: string | null;
  provider: string;
};

export interface NotificationChannelDriver {
  readonly channel: NotificationChannel;
  readonly provider: string;
  send(input: ChannelSendInput): Promise<ChannelSendResult>;
}
