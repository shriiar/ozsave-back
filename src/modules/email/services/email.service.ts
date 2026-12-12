import { Injectable } from '@nestjs/common';
import * as SibApiV3Sdk from 'sib-api-v3-sdk';
import envConfig from 'src/common/config/envConfig';
import { IEmail } from '../email.interface';
import { env } from 'process';


@Injectable()
export class EmailService {
    private readonly apiInstance: SibApiV3Sdk.TransactionalEmailsApi;

    constructor() {
        const defaultClient = SibApiV3Sdk.ApiClient.instance;
        const apiKeyAuth = defaultClient.authentications['api-key'];

        const cfg = envConfig();
        apiKeyAuth.apiKey = cfg.BREVO_API_KEY;

        if (!apiKeyAuth.apiKey) {
            console.error('BREVO_API_KEY missing in envConfig()');
        }

        this.apiInstance = new SibApiV3Sdk.TransactionalEmailsApi();
    }

    async sendEmail(body: IEmail) {
        const { toEmail, toName, subject, htmlContent, textContent, templateId, params } = body;

        if (!toEmail) throw new Error('toEmail is required');

        // example.com is reserved and can never receive mail (test accounts use it): log instead of sending
        if (/@example\.com$/i.test(toEmail)) {
            console.log(`[email not sent: example.com] to=${toEmail} subject=${subject} body=${(textContent || htmlContent || '').replace(/\s+/g, ' ')}`);
            return { skipped: true };
        }

        const sendSmtpEmail = new SibApiV3Sdk.SendSmtpEmail();

        // REQUIRED: sender
        sendSmtpEmail.sender = {
            email: envConfig().BREVO_SENDER_EMAIL,
            name: envConfig().BREVO_SENDER_NAME,
        };

        // REQUIRED: recipient
        sendSmtpEmail.to = [
            {
                email: toEmail,
                name: toName
            }
        ];
        
        if (templateId) {
            sendSmtpEmail.templateId = templateId;
            sendSmtpEmail.params = params;
          } else {
            // OPTION 2: raw subject + html
            sendSmtpEmail.subject = subject || 'Test email';
            sendSmtpEmail.htmlContent =
              htmlContent || `<h1>Hello ${toName || ''}</h1><p>Test email.</p>`;
            if (textContent) sendSmtpEmail.textContent = textContent;
          }

        try {
            const data = await this.apiInstance.sendTransacEmail(sendSmtpEmail);
            return data;
        } catch (err: any) {
            console.error(
                'Brevo error:',
                err.response?.text || err.message || err
            );
            throw err;
        }
    }
}