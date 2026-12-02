import { z } from "zod";

export const ChatStreamRequestSchema = z.object({
  conversationId: z.string().min(1).max(64).optional(),
  message: z.string().trim().min(1, "Message cannot be empty.").max(6000, "Message exceeds 6,000 characters."),
  regenerateMessageId: z.string().min(1).max(64).optional(),
  portalContext: z
    .object({
      currentRoute: z.string().max(120).default("/dashboard"),
      dateRangeLabel: z.string().max(60).default("Last 90 days"),
      business: z.record(z.string(), z.unknown()).optional(),
      kpis: z.record(z.string(), z.unknown()).optional(),
      couriers: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
      settlementsSummary: z.array(z.record(z.string(), z.unknown())).max(40).optional(),
      matchedSettlementDetails: z.array(z.record(z.string(), z.unknown())).max(10).optional(),
      matchedOrders: z.array(z.record(z.string(), z.unknown())).max(25).optional(),
      ordersIndex: z.array(z.string().max(260)).max(350).optional(),
      discrepanciesIndex: z.array(z.string().max(320)).max(200).optional(),
      matchedDiscrepancies: z.array(z.record(z.string(), z.unknown())).max(25).optional(),
      returnsSummary: z.record(z.string(), z.unknown()).optional(),
      expensesSummary: z.record(z.string(), z.unknown()).optional(),
      marginReport: z.record(z.string(), z.unknown()).optional(),
      scanProofSummary: z.record(z.string(), z.unknown()).optional(),
      recentAudit: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
    })
    .optional(),
});

export const CreateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

export const UpdateConversationSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(120, "Title must be 120 characters or less."),
});

export const UpdateAdminSettingsSchema = z.object({
  geminiApiKey: z.string().trim().max(256).optional(),
  clearApiKey: z.boolean().optional(),
  model: z.string().trim().min(2).max(120).optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().min(128).max(32768).optional(),
  enabled: z.boolean().optional(),
  perUserDailyLimit: z.number().int().min(1).max(10000).optional(),
  perMinuteRateLimit: z.number().int().min(1).max(300).optional(),
  allowConversationDelete: z.boolean().optional(),
  retentionDays: z.number().int().min(1).max(3650).optional(),
});

export function sanitizePromptInput(text: string, maxLen = 4000): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/<\/?portal_data[^>]*>/gi, "[redacted-tag]")
    .replace(/<\/?user_message[^>]*>/gi, "[redacted-tag]")
    .replace(/<\/?system[^>]*>/gi, "[redacted-tag]")
    .slice(0, maxLen)
    .trim();
}

export function checkRequestSize(rawBody: string, maxBytes = 256 * 1024): boolean {
  return Buffer.byteLength(rawBody, "utf8") <= maxBytes;
}
