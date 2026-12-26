import { Injectable } from '@nestjs/common';
import {
  EmailAttachment,
  EmailInterface,
} from '@gitroom/nestjs-libraries/emails/email.interface';
import { ResendProvider } from '@gitroom/nestjs-libraries/emails/resend.provider';
import { EmptyProvider } from '@gitroom/nestjs-libraries/emails/empty.provider';
import { NodeMailerProvider } from '@gitroom/nestjs-libraries/emails/node.mailer.provider';
import { TemporalService } from 'nestjs-temporal-core';
import { timer } from '@gitroom/helpers/utils/timer';
import { randomUUID } from 'crypto';

@Injectable()
export class EmailService {
  emailService: EmailInterface;
  constructor(private _temporalService: TemporalService) {
    this.emailService = this.selectProvider(process.env.EMAIL_PROVIDER!);
    console.log('Email service provider:', this.emailService.name);
    for (const key of this.emailService.validateEnvKeys) {
      if (!process.env[key]) {
        console.error(`Missing environment variable: ${key}`);
      }
    }
  }

  hasProvider() {
    return !(this.emailService instanceof EmptyProvider);
  }

  selectProvider(provider: string) {
    switch (provider) {
      case 'resend':
        return new ResendProvider();
      case 'nodemailer':
        return new NodeMailerProvider();
      default:
        return new EmptyProvider();
    }
  }

  async sendEmail(
    to: string,
    subject: string,
    html: string,
    addTo: 'top' | 'bottom',
    replyTo?: string
  ) {
    if (!to || !subject) {
      return;
    }

    return this._temporalService.client
      .getRawClient()
      ?.workflow.start('sendSingleEmailWorkflow', {
        taskQueue: 'main',
        workflowId: `send_email_${randomUUID()}`,
        args: [{ to, subject, html, replyTo, addTo }],
      });
  }

  async sendEmailSync(
    to: string,
    subject: string,
    html: string,
    replyTo?: string
  ) {
    if (to.indexOf('@') === -1) {
      return;
    }

    if (!process.env.EMAIL_FROM_ADDRESS || !process.env.EMAIL_FROM_NAME) {
      console.log(
        'Email sender information not found in environment variables'
      );
      return;
    }

    const websiteUrl = process.env.WEBSITE_URL || 'https://postcherry.com';
    const modifiedHtml = `
    <div style="
        background: linear-gradient(to bottom right, #fff1f3, #ffd9df);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 2rem;
    ">
        <div style="
            background-color: rgba(255, 255, 255, 0.9);
            backdrop-filter: blur(4px);
            border-radius: 0.5rem;
            box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04);
            max-width: 48rem;
            width: 100%;
            padding: 2rem;
        ">
            <h1 style="
                font-size: 1.875rem;
                font-weight: bold;
                margin-bottom: 1.5rem;
                text-align: left;
                color: #1f2937;
            ">${subject}</h1>
            
            <div style="
                margin-bottom: 2rem;
                color: #374151;
            ">
                ${html}
            </div>
            
            <div style="
                display: flex;
                align-items: center;
                border-top: 1px solid #e5e7eb;
                padding-top: 1.5rem;
            ">
                <div>
                    <h2 style="
                        font-size: 1.25rem;
                        font-weight: 600;
                        color: #1f2937;
                        margin: 0;
                    ">${process.env.EMAIL_FROM_NAME}</h2>
                    <div style="font-size: 12px">
                      You can change your notification preferences in your <a href="${process.env.FRONTEND_URL}/settings" style="color: #D21F3C;">account settings.</a>
                     </div>
                    <div style="font-size: 12px; color: #6b7280; margin-top: 0.75rem;">
                      KHAMAR X LLC, 1209 Mountain Road Place NE, Albuquerque, NM 87110, USA
                    </div>
                    <div style="font-size: 12px; margin-top: 0.25rem;">
                      <a href="${websiteUrl}/privacy/" style="color: #D21F3C;">Privacy Policy</a>
                      &nbsp;&middot;&nbsp;
                      <a href="${websiteUrl}/terms/" style="color: #D21F3C;">Terms of Service</a>
                    </div>
                </div>
            </div>
        </div>
    </div>
    `;

    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const sends = await this.emailService.sendEmail(
          to,
          subject,
          modifiedHtml,
          process.env.EMAIL_FROM_NAME,
          process.env.EMAIL_FROM_ADDRESS,
          replyTo
        );
        console.log(sends);
        return;
      } catch (err) {
        lastErr = err;
        console.log(`Email attempt ${attempt + 1}/3 failed:`, err);
        if (attempt < 2) {
          await timer(700);
        }
      }
    }
    console.log(`Email to ${to} failed after 3 attempts:`, lastErr);
  }

  // Sends right away (not through the email workflow, a file does not belong in workflow
  // arguments) with the body exactly as given, without the app template around it.
  // The sender is always the platform (EMAIL_FROM_NAME), users never choose the "from" name.
  // Never throws, true when the provider accepted the email
  async sendEmailWithAttachments(
    to: string,
    subject: string,
    html: string,
    attachments: EmailAttachment[]
  ): Promise<boolean> {
    if (!this.hasProvider() || !to || to.indexOf('@') === -1 || !subject) {
      return false;
    }

    if (!process.env.EMAIL_FROM_ADDRESS) {
      console.log('Email sender address not found in environment variables');
      return false;
    }

    // the name goes into the "from" header as it is, so it can not carry quotes, brackets or new lines
    const emailFromName =
      (process.env.EMAIL_FROM_NAME || '')
        .replace(/["<>,;\r\n]/g, '')
        .trim()
        .slice(0, 60) || process.env.EMAIL_FROM_ADDRESS;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await this.emailService.sendEmail(
          to,
          subject,
          html,
          emailFromName,
          process.env.EMAIL_FROM_ADDRESS,
          undefined,
          attachments
        );
        return true;
      } catch (err) {
        console.log(`Email attempt ${attempt + 1}/3 failed:`, err);
        if (attempt < 2) {
          await timer(700);
        }
      }
    }

    console.log(`Email with attachments to ${to} failed after 3 attempts`);
    return false;
  }
}
