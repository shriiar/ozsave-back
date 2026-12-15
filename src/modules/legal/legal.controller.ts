import { Controller, Get, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { EnvVariables } from 'src/common/config/envConsts';
import { privacyPolicyHtml } from './privacy-policy';
import { supportPageHtml } from './support-page';

// Public pages (no sign-in): the privacy policy and support page that App Store Connect and the app link to
@ApiExcludeController()
@Controller()
export class LegalController {
	constructor(private readonly config: ConfigService) { }

	@Get('privacy')
	privacy(@Res() res: Response) {
		res.set('Cache-Control', 'public, max-age=3600');
		res.type('html').send(privacyPolicyHtml(this.config.get(EnvVariables.PRIVACY_CONTACT_EMAIL)));
	}

	@Get('support')
	support(@Res() res: Response) {
		res.set('Cache-Control', 'public, max-age=3600');
		res.type('html').send(supportPageHtml(
			process.env.SUPPORT_CONTACT_EMAIL || this.config.get(EnvVariables.PRIVACY_CONTACT_EMAIL),
		));
	}
}
