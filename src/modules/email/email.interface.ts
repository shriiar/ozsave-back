export interface IEmail {
    toEmail: string
    toName: string;
    subject: string;
    htmlContent?: string;
    code?: string;
    templateId?: number;
    params?: Record<string, any>;
}