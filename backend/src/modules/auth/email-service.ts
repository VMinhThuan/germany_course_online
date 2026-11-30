import nodemailer, { type Transporter } from "nodemailer";
import type { AppConfig } from "../../config/env.js";

export type PasswordResetEmail = {
  to: string;
  resetUrl: string;
  expiresAt: Date;
};

export type NotificationEmail = {
  to: string[];
  subject: string;
  text: string;
  html?: string;
};

export type EmailDeliveryResult = { messageId?: string };

export interface EmailService {
  readonly available: boolean;
  sendPasswordReset(message: PasswordResetEmail): Promise<void>;
  sendNotification(message: NotificationEmail): Promise<EmailDeliveryResult>;
}

export class FakeEmailService implements EmailService {
  readonly available = true;
  readonly deliveries: PasswordResetEmail[] = [];
  readonly notificationDeliveries: NotificationEmail[] = [];
  notificationFailuresRemaining = 0;

  async sendPasswordReset(message: PasswordResetEmail): Promise<void> {
    this.deliveries.push(message);
  }

  async sendNotification(
    message: NotificationEmail,
  ): Promise<EmailDeliveryResult> {
    if (this.notificationFailuresRemaining > 0) {
      this.notificationFailuresRemaining -= 1;
      throw new Error("Simulated notification delivery failure.");
    }
    this.notificationDeliveries.push(message);
    return { messageId: `fake-${this.notificationDeliveries.length}` };
  }
}

class SmtpEmailService implements EmailService {
  readonly available = true;
  private readonly transporter: Transporter;

  constructor(private readonly config: AppConfig) {
    const smtp = config.smtp;
    if (!smtp) throw new Error("SMTP configuration is required.");
    this.transporter = nodemailer.createTransport(
      createSmtpTransportOptions(smtp),
    );
  }

  async sendPasswordReset(message: PasswordResetEmail): Promise<void> {
    const smtp = this.config.smtp;
    if (!smtp) return;
    await this.transporter.sendMail({
      from: smtp.from,
      to: message.to,
      subject: "PAniverseDeutsch · Đặt lại mật khẩu",
      text: [
        "PAniverseDeutsch",
        "ĐẶT LẠI MẬT KHẨU",
        "",
        "Chúng tôi đã nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn.",
        `Mở liên kết để tạo mật khẩu mới: ${message.resetUrl}`,
        `Liên kết có hiệu lực đến: ${formatEmailDate(message.expiresAt)}.`,
        "",
        "Nếu bạn không thực hiện yêu cầu này, bạn có thể bỏ qua email này.",
      ].join("\n"),
      html: buildPasswordResetHtml(message),
    });
  }

  async sendNotification(
    message: NotificationEmail,
  ): Promise<EmailDeliveryResult> {
    const smtp = this.config.smtp;
    if (!smtp) throw new Error("SMTP is not configured.");
    const result = await this.transporter.sendMail({
      from: smtp.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });
    return { messageId: result.messageId };
  }
}

export function createSmtpTransportOptions(
  smtp: Omit<NonNullable<AppConfig["smtp"]>, "secure"> & {
    secure?: boolean;
  },
) {
  const secure = smtp.secure ?? smtp.port === 465;
  return {
    host: smtp.host,
    port: smtp.port,
    secure,
    requireTLS: secure ? false : true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
    auth:
      smtp.user && smtp.password
        ? { user: smtp.user, pass: smtp.password }
        : undefined,
  };
}

function buildPasswordResetHtml(message: PasswordResetEmail): string {
  const expiry = formatEmailDate(message.expiresAt);
  return `
<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>PAniverseDeutsch · Đặt lại mật khẩu</title>
  </head>
  <body style="margin:0;background:#f4f9fa;color:#203039;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Liên kết đặt lại mật khẩu PAniverseDeutsch của bạn.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f9fa;">
      <tr>
        <td align="center" style="padding:28px 12px 40px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#ffffff;border:1px solid #dce9eb;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;background:#006b70;color:#ffffff;">
                <div style="font-size:20px;font-weight:700;letter-spacing:.2px;">PAniverseDeutsch</div>
                <div style="margin-top:7px;color:#c9f2f0;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Bảo mật tài khoản</div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <div style="display:inline-block;padding:7px 11px;border-radius:999px;background:#e8f1ff;color:#245ca8;font-size:12px;font-weight:700;">● Yêu cầu đặt lại mật khẩu</div>
                <h1 style="margin:18px 0 10px;color:#203039;font-size:25px;line-height:34px;">Tạo mật khẩu mới</h1>
                <p style="margin:0;color:#60747c;font-size:15px;line-height:24px;">Chúng tôi đã nhận được yêu cầu đặt lại mật khẩu cho tài khoản PAniverseDeutsch của bạn.</p>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:28px;">
                  <tr>
                    <td align="center">
                      <a href="${escapeHtml(message.resetUrl)}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:#006b70;color:#ffffff;font-size:15px;font-weight:700;line-height:22px;text-decoration:none;">Đặt lại mật khẩu</a>
                    </td>
                  </tr>
                </table>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;background:#f4f9fa;border-radius:12px;">
                  <tr>
                    <td style="padding:16px;color:#60747c;font-size:13px;line-height:21px;">
                      Liên kết này chỉ sử dụng một lần và có hiệu lực đến <strong style="color:#203039;">${escapeHtml(expiry)}</strong>.
                    </td>
                  </tr>
                </table>

                <p style="margin:24px 0 0;color:#60747c;font-size:13px;line-height:21px;">Nếu bạn không thực hiện yêu cầu này, hãy bỏ qua email. Mật khẩu hiện tại của bạn sẽ không thay đổi.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:18px 32px;border-top:1px solid #e5eef0;color:#8a9aa0;font-size:12px;line-height:19px;">Email tự động từ PAniverseDeutsch · Vui lòng không trả lời email này.</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`.trim();
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );
}

function formatEmailDate(value: Date): string {
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(value);
}

class UnavailableEmailService implements EmailService {
  readonly available = false;
  async sendPasswordReset(): Promise<void> {
    throw new Error("SMTP is not configured.");
  }

  async sendNotification(): Promise<EmailDeliveryResult> {
    throw new Error("SMTP is not configured.");
  }
}

export function createEmailService(config: AppConfig): EmailService {
  if (config.smtp) return new SmtpEmailService(config);
  if (config.nodeEnv === "development" || config.nodeEnv === "test")
    return new FakeEmailService();
  return new UnavailableEmailService();
}
