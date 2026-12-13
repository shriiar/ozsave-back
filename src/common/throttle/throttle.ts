import { ExecutionContext, Injectable } from '@nestjs/common';
import { Throttle, ThrottlerException, ThrottlerGuard } from '@nestjs/throttler';

const MINUTE = 60_000;

// Every HTTP route: 300 requests a minute per IP (a whole household can share one IP).
export const DEFAULT_THROTTLE = { name: 'default', ttl: MINUTE, limit: 300 };

// Tighter limits for routes worth guessing at, or that cost money or send email.
export const ThrottleLogin = () => Throttle({ default: { ttl: MINUTE, limit: 10 } });
export const ThrottleSignUp = () => Throttle({ default: { ttl: MINUTE, limit: 5 } });
export const ThrottleEmailSend = () => Throttle({ default: { ttl: MINUTE, limit: 3 } });
export const ThrottleCodeCheck = () => Throttle({ default: { ttl: MINUTE, limit: 10 } });
export const ThrottleAi = () => Throttle({ default: { ttl: MINUTE, limit: 10 } });

// Only rate-limit HTTP; leave the socket gateway alone.
@Injectable()
export class HttpThrottlerGuard extends ThrottlerGuard {
	async canActivate(context: ExecutionContext): Promise<boolean> {
		if (context.getType() !== 'http') return true;
		return super.canActivate(context);
	}

	// The app shows this message to the person as-is.
	protected async throwThrottlingException(): Promise<void> {
		throw new ThrottlerException('Too many tries. Please wait a minute and try again.');
	}
}
