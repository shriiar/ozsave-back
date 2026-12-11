import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    DeepseekApiResponse,
    DeepseekChatOptions,
    DeepseekChatResult,
    DeepseekJsonResult,
    DeepseekUsage,
} from '../deepseek.types';

const BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-flash';
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 2;

/**
 * Single place that talks to the DeepSeek API.
 * Feature modules (receipt parsing, dashboard summary, ...) inject this service
 * and never call DeepSeek directly, so the provider can be swapped in one file.
 */
@Injectable()
export class DeepseekService {
    private readonly logger = new Logger(DeepseekService.name);
    private readonly apiKey: string | undefined;
    private readonly model: string;

    constructor(private readonly configService: ConfigService) {
        this.apiKey = this.configService.get<string>('DEEPSEEK_API_KEY');
        this.model = this.configService.get<string>('DEEPSEEK_MODEL') || DEFAULT_MODEL;

        if (!this.apiKey) {
            // Don't crash the whole app: AI features just report as unavailable.
            this.logger.warn('DEEPSEEK_API_KEY is missing; DeepSeek features are disabled');
        }
    }

    isConfigured(): boolean {
        return Boolean(this.apiKey);
    }

    async chat(options: DeepseekChatOptions): Promise<DeepseekChatResult> {
        if (!this.apiKey) {
            throw new ServiceUnavailableException('AI service is not configured');
        }

        const body: Record<string, unknown> = {
            model: this.model,
            messages: options.messages,
            stream: false,
            thinking: { type: options.thinking ? 'enabled' : 'disabled' },
        };
        if (options.thinking && options.reasoningEffort) body.reasoning_effort = options.reasoningEffort;
        if (options.json) body.response_format = { type: 'json_object' };
        if (options.temperature !== undefined) body.temperature = options.temperature;
        if (options.maxTokens !== undefined) body.max_tokens = options.maxTokens;

        const startedAt = Date.now();
        const response = await this.post(body, options);
        const durationMs = Date.now() - startedAt;

        const choice = response.choices?.[0];
        const content = choice?.message?.content?.trim() ?? '';
        const usage = this.toUsage(response);

        this.logger.log(
            `[${options.feature}] ${response.model ?? this.model} ${durationMs}ms ` +
            `tokens in=${usage.promptTokens} (cached ${usage.cacheHitTokens}) out=${usage.completionTokens}`,
        );

        if (!content) {
            throw new ServiceUnavailableException('AI service returned an empty response');
        }

        return {
            content,
            reasoning: choice?.message?.reasoning_content ?? null,
            finishReason: choice?.finish_reason ?? null,
            model: response.model ?? this.model,
            usage,
            durationMs,
        };
    }

    /**
     * Chat call that must return one JSON object. The caller should still validate the
     * shape (and any numbers) before trusting it: this only guarantees it parses.
     */
    async chatJson<T>(options: Omit<DeepseekChatOptions, 'json'>): Promise<DeepseekJsonResult<T>> {
        const { content, ...rest } = await this.chat({ ...options, json: true });

        if (rest.finishReason === 'length') {
            throw new ServiceUnavailableException('AI response was cut off (max tokens reached)');
        }

        const cleaned = content
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/```$/i, '')
            .trim();

        try {
            return { ...rest, data: JSON.parse(cleaned) as T, raw: cleaned };
        } catch {
            this.logger.error(`[${options.feature}] invalid JSON from DeepSeek: ${cleaned.slice(0, 500)}`);
            throw new ServiceUnavailableException('AI service returned invalid JSON');
        }
    }

    private async post(body: Record<string, unknown>, options: DeepseekChatOptions): Promise<DeepseekApiResponse> {
        let lastError = 'unknown error';

        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            try {
                const res = await fetch(`${BASE_URL}/chat/completions`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${this.apiKey}`,
                    },
                    body: JSON.stringify(body),
                    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
                });

                const json = (await res.json().catch(() => ({}))) as DeepseekApiResponse;

                if (res.ok) {
                    return json;
                }

                lastError = `HTTP ${res.status}: ${json.error?.message ?? res.statusText}`;

                // 402 = out of balance, 401 = bad key, 400/422 = bad request: retrying won't help.
                const retryable = res.status === 429 || res.status >= 500;
                if (!retryable) {
                    break;
                }
            } catch (error) {
                lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
            }

            if (attempt < MAX_ATTEMPTS) {
                await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
            }
        }

        this.logger.error(`[${options.feature}] DeepSeek request failed: ${lastError}`);
        throw new ServiceUnavailableException('AI service is unavailable right now');
    }

    private toUsage(response: DeepseekApiResponse): DeepseekUsage {
        const u = response.usage ?? {};
        return {
            promptTokens: u.prompt_tokens ?? 0,
            completionTokens: u.completion_tokens ?? 0,
            totalTokens: u.total_tokens ?? 0,
            cacheHitTokens: u.prompt_cache_hit_tokens ?? 0,
            cacheMissTokens: u.prompt_cache_miss_tokens ?? 0,
        };
    }
}
