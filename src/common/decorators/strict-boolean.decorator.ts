import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, ValidateIf, ValidationOptions } from 'class-validator';

/**
 * A true/false field that must be sent as a real true or false.
 * The global ValidationPipe uses enableImplicitConversion, which turns any non-empty text (even "false")
 * and any number but 0 into true before validation. This keeps the value as it was sent, so IsBoolean
 * refuses text, numbers and null instead of saving the opposite of what was meant.
 *
 * `optional`: the field may be left out. Use this instead of IsOptional, which also lets null through
 * (a bill saved with isActive: null stops running as if it were paused).
 */
export function StrictBoolean(options?: ValidationOptions & { optional?: boolean }) {
    const { optional, ...validation } = options ?? {};
    return applyDecorators(
        Transform(({ obj, key }) => obj[key]),
        ...(optional ? [ValidateIf((_o: unknown, value: unknown) => value !== undefined)] : []),
        IsBoolean(validation),
    );
}
