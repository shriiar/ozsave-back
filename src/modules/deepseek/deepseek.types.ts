import { CostCategory } from 'src/modules/cost/cost.interface';

export type DeepseekRole = 'system' | 'user' | 'assistant';

export type DeepseekMessage = {
    role: DeepseekRole;
    content: string;
};

export type DeepseekChatOptions = {
    messages: DeepseekMessage[];
    /** Short label for logs and usage tracking, e.g. 'receipt-parse' or 'dashboard-summary'. */
    feature: string;
    /** Ask DeepSeek to return a single JSON object. The prompt must mention "json". */
    json?: boolean;
    /** Step-by-step "thinking" mode. Off by default: slower and costs more tokens. */
    thinking?: boolean;
    reasoningEffort?: 'low' | 'medium' | 'high';
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
};

export type DeepseekUsage = {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cacheHitTokens: number;
    cacheMissTokens: number;
};

export type DeepseekChatResult = {
    content: string;
    reasoning: string | null;
    finishReason: string | null;
    model: string;
    usage: DeepseekUsage;
    durationMs: number;
};

export type DeepseekJsonResult<T> = Omit<DeepseekChatResult, 'content'> & {
    data: T;
    raw: string;
};

/** Shape of DeepSeek's OpenAI-compatible /chat/completions response (only the fields we use). */
export type DeepseekApiResponse = {
    model?: string;
    choices?: {
        finish_reason?: string | null;
        message?: {
            content?: string | null;
            reasoning_content?: string | null;
        };
    }[];
    usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_cache_hit_tokens?: number;
        prompt_cache_miss_tokens?: number;
    };
    error?: { message?: string; type?: string; code?: string };
};

/* ---------- Receipt parsing ---------- */

/** What we ask DeepSeek to return (untrusted until normalised). */
export type ReceiptAiResponse = {
    store?: string | null;
    date?: string | null;
    items?: { name?: string; amount?: number | string; category?: string }[];
    adjustments?: { label?: string; amount?: number | string }[];
    total?: number | string | null;
};

/** One item, shaped like CostItemDto so the app can pre-fill the Add Cost form. */
export type ParsedReceiptItem = {
    name: string;
    amount: number;
    category: CostCategory;
    paidBy: string;
    sharedBy: string[];
};

export type ParsedReceiptAdjustment = {
    label: string;
    amount: number;
};

export type ParsedReceipt = {
    store: string | null;
    date: string | null;
    items: ParsedReceiptItem[];
    adjustments: ParsedReceiptAdjustment[];
    itemsSum: number;
    adjustmentsSum: number;
    calculatedTotal: number;
    total: number | null;
    warnings: string[];
};
