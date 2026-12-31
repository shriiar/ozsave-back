import { Transform } from 'class-transformer';
import { ValidateIf } from 'class-validator';

/**
 * Keep a field as it was sent. The global ValidationPipe's implicit conversion turns anything into the
 * declared type first (an object becomes "[object Object]", 12345 becomes "12345"), so IsString would
 * never fail. With this, a name sent as {"$ne":1} or a number is turned down instead of being saved.
 */
export const AsSent = () => Transform(({ obj, key }) => obj[key]);

/**
 * Optional on an edit, but if it's sent it must be a real value: unlike IsOptional, null isn't let through
 * (before, `amount: null` made a bill $0 and crashed a cost edit).
 */
export const IfSent = () => ValidateIf((_o: any, v: any) => v !== undefined);
