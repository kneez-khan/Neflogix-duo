export interface ChatConversation {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
  lastMessagePreview?: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  model?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  latencyMs?: number | null;
  createdAt: string;
}

export interface PortalContextPayload {
  currentRoute: string;
  dateRangeLabel: string;
  business?: {
    name: string;
    currency: string;
    tolerance: number;
    slaDays: number;
    writeOffLimit: number;
  };
  kpis?: Record<string, unknown>;
  couriers?: Record<string, unknown>[];
  settlementsSummary?: Record<string, unknown>[];
  matchedSettlementDetails?: Record<string, unknown>[];
  matchedOrders?: Record<string, unknown>[];
  ordersIndex?: string[];
  discrepanciesIndex?: string[];
  matchedDiscrepancies?: Record<string, unknown>[];
  returnsSummary?: Record<string, unknown>;
  expensesSummary?: Record<string, unknown>;
  marginReport?: Record<string, unknown>;
  scanProofSummary?: Record<string, unknown>;
  recentAudit?: Record<string, unknown>[];
}

export interface GeminiAdminSettingsPublic {
  hasApiKey: boolean;
  apiKeyHint: string | null;
  envKeyConfigured: boolean;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  enabled: boolean;
  perUserDailyLimit: number;
  perMinuteRateLimit: number;
  allowConversationDelete: boolean;
  retentionDays: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface GeminiModelOption {
  id: string;
  displayName: string;
  description: string;
  source: "live_api" | "curated";
}

export interface UsageAnalyticsSummary {
  totalRequests: number;
  requestsToday: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  avgLatencyMs: number;
  errorCount: number;
  byUser: { userId: string; userName: string; requests: number; totalTokens: number }[];
  byModel: { model: string; requests: number; totalTokens: number }[];
  recentErrors: { id: string; userId: string; endpoint: string; errorCode: string; message: string; createdAt: string }[];
}
