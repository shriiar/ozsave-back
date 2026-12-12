export interface IEmail {
    toEmail: string
    toName: string;
    subject: string;
    htmlContent?: string;
    /** plain-text part sent alongside the HTML */
    textContent?: string;
    code?: string;
    templateId?: number;
    params?: Record<string, any>;
}