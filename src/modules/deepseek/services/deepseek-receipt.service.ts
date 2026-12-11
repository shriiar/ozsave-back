import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { CostCategory } from 'src/modules/cost/cost.interface';
import { DeepseekService } from './deepseek.service';
import {
    ParsedReceipt,
    ParsedReceiptAdjustment,
    ParsedReceiptItem,
    ReceiptAiResponse,
} from '../deepseek.types';

// Same limits as CostItemDto, so every returned item can be saved through POST /cost/add.
const COST_NAME_MIN = 3;
const COST_NAME_MAX = 20;
const COST_AMOUNT_MIN = 0.01;

const DAILY_SCAN_LIMIT = 30;
const TOTAL_TOLERANCE = 0.02;

const CATEGORIES = Object.values(CostCategory) as string[];

@Injectable()
export class DeepseekReceiptService {
    // In-memory per-user daily counter. Resets on restart, which is fine for one server instance.
    private readonly scansToday = new Map<string, number>();

    constructor(
        private readonly deepseekService: DeepseekService,
    ) { }

    async parseReceipt(lines: string[], userId: string): Promise<ParsedReceipt> {
        this.checkDailyLimit(userId);

        const cleanLines = this.stripSensitiveLines(lines);

        const result = await this.deepseekService.chatJson<ReceiptAiResponse>({
            feature: 'receipt-parse',
            temperature: 0,
            maxTokens: 4000,
            messages: [
                { role: 'system', content: this.buildPrompt() },
                { role: 'user', content: cleanLines.join('\n') },
            ],
        });

        return this.toParsedReceipt(result.data, userId);
    }

    private buildPrompt(): string {
        return `
You turn OCR text from a shopping receipt into json for a shared-expenses app in Australia.

The OCR text is one line per row, top to bottom. Text in columns is often split apart:
item names may appear first as a block and their prices later as a separate block, in the same order.
Pair each item with its price by that order. Fix obvious OCR typos in names (e.g. "Olive 011" -> "Olive Oil", "Plain Plour" -> "Plain Flour").

Return one json object with exactly these keys:
{
  "store": string or null,
  "date": "YYYY-MM-DD" or null (Australian receipts write dates as DD/MM/YYYY),
  "items": [{ "name": string, "amount": number, "category": string }],
  "adjustments": [{ "label": string, "amount": number }],
  "total": number or null
}

Rules:
- items: one entry per purchased product. "amount" is the line total in dollars (for "2 @ 2.75 Tomato Tin" the amount is 5.50).
- name: short and clear, at most ${COST_NAME_MAX} characters, keep size if it fits (e.g. "Milk 2L", "Basmati Rice 5kg").
- category: exactly one of ${CATEGORIES.join(', ')}.
- adjustments: discounts (negative amounts), surcharges, delivery or tips (positive amounts). Not items.
- total: the final amount paid as printed on the receipt (TOTAL / AMOUNT DUE), not the subtotal.
- Ignore subtotal, GST, payment method, change, card and loyalty lines; they are not items or adjustments.
- Never invent items or prices that are not in the text.
`.trim();
    }

    private toParsedReceipt(ai: ReceiptAiResponse, userId: string): ParsedReceipt {
        const warnings: string[] = [];

        const items: ParsedReceiptItem[] = [];
        for (const raw of Array.isArray(ai?.items) ? ai.items : []) {
            const amount = this.toMoney(raw?.amount);
            const name = this.toCostName(raw?.name);

            if (amount === null || amount < COST_AMOUNT_MIN) {
                warnings.push(`Skipped "${name}": no valid price`);
                continue;
            }

            items.push({
                name,
                amount,
                category: CATEGORIES.includes(raw?.category) ? (raw.category as CostCategory) : CostCategory.other,
                paidBy: userId,
                sharedBy: [],
            });
        }

        const adjustments: ParsedReceiptAdjustment[] = [];
        for (const raw of Array.isArray(ai?.adjustments) ? ai.adjustments : []) {
            const amount = this.toMoney(raw?.amount);
            if (amount === null || amount === 0) continue;
            adjustments.push({ label: String(raw?.label ?? 'Adjustment').trim().slice(0, 40), amount });
        }

        const itemsSum = this.round(items.reduce((sum, item) => sum + item.amount, 0));
        const adjustmentsSum = this.round(adjustments.reduce((sum, adj) => sum + adj.amount, 0));
        const calculatedTotal = this.round(itemsSum + adjustmentsSum);
        const total = this.toMoney(ai?.total);

        if (items.length === 0) {
            warnings.push('No items found. Try a clearer photo or add the cost manually.');
        }
        if (total === null) {
            warnings.push('Could not find the receipt total. Please check the amounts.');
        } else if (Math.abs(calculatedTotal - total) > TOTAL_TOLERANCE) {
            warnings.push(`Items add up to $${calculatedTotal.toFixed(2)} but the receipt total is $${total.toFixed(2)}. Please check the amounts.`);
        }

        return {
            store: typeof ai?.store === 'string' && ai.store.trim() ? ai.store.trim() : null,
            date: this.toDate(ai?.date),
            items,
            adjustments,
            itemsSum,
            adjustmentsSum,
            calculatedTotal,
            total,
            warnings,
        };
    }

    private checkDailyLimit(userId: string): void {
        const today = new Date().toISOString().slice(0, 10);
        const key = `${userId}:${today}`;
        const count = this.scansToday.get(key) ?? 0;

        if (count >= DAILY_SCAN_LIMIT) {
            throw new HttpException(
                `Daily receipt scan limit (${DAILY_SCAN_LIMIT}) reached. Please add costs manually or try again tomorrow.`,
                HttpStatus.TOO_MANY_REQUESTS,
            );
        }

        // Drop old days so the map does not grow forever.
        for (const existing of this.scansToday.keys()) {
            if (!existing.endsWith(today)) this.scansToday.delete(existing);
        }
        this.scansToday.set(key, count + 1);
    }

    /** Card numbers and similar never leave our server. */
    private stripSensitiveLines(lines: string[]): string[] {
        return lines
            .map((line) => String(line ?? '').trim())
            .filter((line) => line.length > 0)
            .filter((line) =>
                !/[*xX•]{4,}/.test(line) &&                // masked card numbers, e.g. ************1234
                !/^[*xX•\s]*\*\s*\d{4}$/.test(line) &&     // split masked tail, e.g. *1234
                !/\b(?:visa|mastercard|amex|card|eftpos|debit|credit)\b.*\.{3,}\s*\d{4}\b/i.test(line) && // VISA ....5678
                !/\b\d{12,19}\b/.test(line) &&             // full card numbers
                !/\b(?:\d{4}[ -]){3}\d{1,4}\b/.test(line),
            );
    }

    private toCostName(value: unknown): string {
        let name = String(value ?? '').replace(/\s+/g, ' ').trim();
        if (name.length > COST_NAME_MAX) name = name.slice(0, COST_NAME_MAX).trim();
        if (name.length < COST_NAME_MIN) name = (name ? `${name} item` : 'Receipt item').slice(0, COST_NAME_MAX);
        return name;
    }

    private toMoney(value: unknown): number | null {
        const num = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[$,\s]/g, ''));
        return Number.isFinite(num) ? this.round(num) : null;
    }

    private toDate(value: unknown): string | null {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
        return Number.isNaN(new Date(value).getTime()) ? null : value;
    }

    private round(value: number): number {
        return Math.round(value * 100) / 100;
    }
}
