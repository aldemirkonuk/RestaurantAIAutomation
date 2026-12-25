import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsOptional, IsString, MaxLength } from "class-validator";

export class RegisterDeviceDto {
  @ApiProperty({ description: "Expo push token (ExponentPushToken[...])" })
  @IsString()
  @MaxLength(200)
  expoPushToken: string;

  @ApiPropertyOptional({ enum: ["ios", "android", "unknown"] })
  @IsOptional()
  @IsIn(["ios", "android", "unknown"])
  platform?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  appVersion?: string;
}

export type DecisionKind =
  | "order_approval"
  | "draft_approval"
  | "receipt_verification"
  | "alert";

export type FeedPriority = "low" | "medium" | "high" | "critical";

/**
 * One card in the mobile decision feed. `id` is stable across refreshes
 * (`${kind}:${entityId}`, except a delivery card, which is keyed on its notice
 * because one order can have several) so the client can animate removals (Sediment
 * Settle) and dedupe optimistic updates.
 */
export interface FeedItem {
  id: string;
  kind: DecisionKind;
  title: string;
  subtitle: string;
  wineName: string | null;
  providerName: string | null;
  amount: number | null;
  quantity: number | null;
  priority: FeedPriority;
  score: number;
  createdAt: string;
  entityId: string;
  orderId: string | null;
  conversationId: string | null;
  notificationId: string | null;
  draftContent: string | null;
  meta: Record<string, any>;
}

/** The books the feed is composed from. */
export type FeedSource = "orders" | "conversations" | "notifications";

export interface FeedResponse {
  items: FeedItem[];
  /**
   * The books that could not be read. Empty means the list is whole; anything
   * named here means the counts below are a floor, never the full number.
   */
  unreadable: FeedSource[];
  counts: {
    total: number;
    orderApprovals: number;
    draftApprovals: number;
    receiptVerifications: number;
    alerts: number;
  };
  generatedAt: string;
}

export interface TodayPulseResponse {
  revenueToday: number | null;
  checksToday: number | null;
  revenueLastWeek: number | null;
  deltaPct: number | null;
  /**
   * Why `revenueToday` is what it is: `read` a figure; `no_till` this house
   * has never had a check land; `unreadable` it has, or whether it has is not
   * known, and today's figure could not be read.
   */
  sales: "read" | "no_till" | "unreadable";
  /** Null when any part of the feed could not be read: not known, never 0. */
  pendingDecisions: number | null;
  criticalCount: number | null;
  windowStart: string;
  windowEnd: string;
  generatedAt: string;
}
