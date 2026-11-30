import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import type { EmailService, NotificationEmail } from "../auth/email-service.js";
import { EmailLog, User } from "../../db/models/index.js";

const MAX_ATTEMPTS = 5;
const LEASE_MS = 60_000;
const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 30 * 60_000;

type WorkerOptions = {
  now?: () => Date;
  frontendBaseUrl?: string;
  adminNotificationEmail?: string;
};

type OutboxJob = {
  _id: Types.ObjectId;
  userId?: { toString(): string } | null;
  recipientType: "ADMIN" | "STUDENT";
  recipientEmail?: string | null;
  templateType:
    | "TRANSFER_SUBMITTED_ADMIN"
    | "ORDER_REJECTED_STUDENT"
    | "ORDER_APPROVED_STUDENT"
    | "RENEWAL_APPROVED_STUDENT"
    | "ORDER_CANCELLED_STUDENT"
    | "ENROLLMENT_GRANTED_STUDENT"
    | "ENROLLMENT_REVOKED_STUDENT"
    | "ENROLLMENT_RESTORED_STUDENT"
    | "ENROLLMENT_EXTENDED_STUDENT";
  subject: string;
  templateData: unknown;
  attempts: number;
  leaseToken: string;
};

export class EmailOutboxWorker {
  private readonly now: () => Date;
  private readonly frontendBaseUrl: string;
  private readonly adminNotificationEmail: string | undefined;

  constructor(
    private readonly emailService: EmailService,
    options: WorkerOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.frontendBaseUrl = (options.frontendBaseUrl ?? "").replace(/\/$/, "");
    this.adminNotificationEmail = options.adminNotificationEmail;
  }

  /** Process one known outbox row after its transaction has committed. */
  async processMessage(messageId: Types.ObjectId | string): Promise<boolean> {
    if (!this.emailService.available) return false;
    const id =
      typeof messageId === "string" ? new Types.ObjectId(messageId) : messageId;
    const job = await this.claim({ _id: id });
    if (!job) return false;
    await this.deliver(job);
    return true;
  }

  /**
   * Re-queue one failed notification for an explicit Admin retry.
   * The compare-and-set keeps two Admin clicks from creating two deliveries.
   */
  async retryMessage(messageId: Types.ObjectId | string): Promise<boolean> {
    if (!this.emailService.available) return false;
    const id =
      typeof messageId === "string" ? new Types.ObjectId(messageId) : messageId;
    const now = this.now();
    const reset = await EmailLog.updateOne(
      {
        _id: id,
        status: { $in: ["PENDING", "FAILED"] },
        errorMessage: { $ne: null },
      },
      {
        $set: {
          status: "PENDING",
          availableAt: now,
          errorMessage: null,
          lastErrorCode: null,
          leaseExpiresAt: null,
          leaseToken: null,
        },
      },
    );
    if (reset.modifiedCount !== 1) return false;
    await this.processMessage(id);
    return true;
  }

  private async claim(
    filter: Record<string, unknown> = {},
  ): Promise<OutboxJob | null> {
    const now = this.now();
    return EmailLog.findOneAndUpdate(
      {
        ...filter,
        $or: [
          { status: "PENDING", availableAt: { $lte: now } },
          { status: "PROCESSING", leaseExpiresAt: { $lte: now } },
        ],
      },
      {
        $set: {
          status: "PROCESSING",
          leaseExpiresAt: new Date(now.getTime() + LEASE_MS),
          leaseToken: randomUUID(),
          errorMessage: null,
        },
        $inc: { attempts: 1 },
      },
      { returnDocument: "after", sort: { availableAt: 1, createdAt: 1 } },
    )
      .select("+leaseToken")
      .lean() as Promise<OutboxJob | null>;
  }

  private async deliver(job: OutboxJob): Promise<void> {
    try {
      const notification = await this.buildNotification(job);
      const result = await this.emailService.sendNotification(notification);
      await EmailLog.updateOne(
        { _id: job._id, status: "PROCESSING", leaseToken: job.leaseToken },
        {
          $set: {
            status: "SENT",
            providerMessageId: result.messageId ?? null,
            sentAt: this.now(),
            errorMessage: null,
            lastErrorCode: null,
            leaseExpiresAt: null,
            leaseToken: null,
          },
        },
      );
    } catch (error) {
      const attempt = job.attempts;
      const terminal = attempt >= MAX_ATTEMPTS;
      const backoff = Math.min(
        BASE_BACKOFF_MS * 2 ** (attempt - 1),
        MAX_BACKOFF_MS,
      );
      await EmailLog.updateOne(
        { _id: job._id, status: "PROCESSING", leaseToken: job.leaseToken },
        {
          $set: {
            status: terminal ? "FAILED" : "PENDING",
            availableAt: new Date(this.now().getTime() + backoff),
            errorMessage: terminal
              ? "Notification delivery failed after the retry limit."
              : "Notification delivery failed; Admin retry required.",
            lastErrorCode:
              error instanceof MissingRecipientError
                ? error.code
                : "EMAIL_DELIVERY_FAILED",
            leaseExpiresAt: null,
            leaseToken: null,
          },
        },
      );
    }
  }

  private async buildNotification(job: OutboxJob): Promise<NotificationEmail> {
    const data = asRecord(job.templateData);
    if (job.templateType === "TRANSFER_SUBMITTED_ADMIN") {
      const admins = this.adminNotificationEmail
        ? []
        : await User.find({ role: "ADMIN", status: "ACTIVE" })
            .select("email")
            .lean();
      const recipients = this.adminNotificationEmail
        ? [this.adminNotificationEmail]
        : [...new Set(admins.map((admin) => admin.email).filter(Boolean))];
      if (!recipients.length) throw new MissingRecipientError();
      const orderCode = requiredText(data.orderCode);
      const studentName = requiredText(data.studentName);
      const studentEmail = requiredText(data.studentEmail);
      const courseTitle = requiredText(data.courseTitle);
      const amount = formatVndAmount(requiredText(data.amount));
      const bankName = requiredText(data.bankName);
      const accountNumber = requiredText(data.accountNumber);
      const transferContent = requiredText(data.transferContent);
      const submittedAt = formatEmailDate(requiredText(data.submittedAt));
      const attemptNumber = data.attemptNumber
        ? requiredText(data.attemptNumber)
        : undefined;
      const reviewUrl = `${this.frontendBaseUrl}/admin/orders/${encodeURIComponent(requiredText(data.orderId))}`;
      return {
        to: recipients,
        subject: `[LMS] Cần đối soát giao dịch · ${orderCode}`,
        text: [
          "Có giao dịch chuyển khoản cần đối soát thủ công.",
          `Học viên: ${studentName} (${studentEmail})`,
          `Khóa học: ${courseTitle}`,
          `Mã đơn: ${orderCode}`,
          `Số tiền: ${amount}`,
          `Ngân hàng nhận: ${bankName}`,
          `Số tài khoản nhận: ${accountNumber}`,
          `Nội dung chuyển khoản: ${transferContent}`,
          `Khách xác nhận lúc: ${submittedAt}`,
          ...(attemptNumber ? [`Lần xác nhận: ${attemptNumber}`] : []),
          "Trạng thái: Chờ admin kiểm tra",
          `XEM VÀ DUYỆT GIAO DỊCH: ${reviewUrl}`,
          "Link chỉ mở giao dịch; không tự động phê duyệt.",
        ].join("\n"),
        html: buildAdminTransferNotificationHtml({
          orderCode,
          studentName,
          studentEmail,
          courseTitle,
          amount,
          bankName,
          accountNumber,
          transferContent,
          submittedAt,
          ...(attemptNumber ? { attemptNumber } : {}),
          reviewUrl,
        }),
      };
    }

    if (job.templateType === "ORDER_REJECTED_STUDENT") {
      if (!job.recipientEmail) throw new MissingRecipientError();
      const orderCode = requiredText(data.orderCode);
      const courseTitle = data.courseTitle
        ? requiredText(data.courseTitle)
        : "Khóa học đã chọn";
      const amount = data.amount
        ? formatVndAmount(requiredText(data.amount))
        : undefined;
      const reason = requiredText(data.reason);
      const orderUrl = data.orderId
        ? `${this.frontendBaseUrl}/student/orders/${encodeURIComponent(requiredText(data.orderId))}`
        : undefined;
      return {
        to: [job.recipientEmail],
        subject: `[PAniverseDeutsch] Cập nhật xác nhận thanh toán · ${orderCode}`,
        text: [
          "PAniverseDeutsch",
          "CẬP NHẬT XÁC NHẬN THANH TOÁN",
          "",
          `Yêu cầu xác nhận thanh toán cho ${courseTitle} chưa được chấp nhận.`,
          `Mã đơn hàng: ${orderCode}`,
          ...(amount ? [`Số tiền: ${amount}`] : []),
          `Lý do: ${reason}`,
          "",
          "Bạn có thể kiểm tra lại giao dịch, tải lên minh chứng mới và gửi lại yêu cầu từ trang đơn hàng.",
          ...(orderUrl ? [`Mở đơn hàng: ${orderUrl}`] : []),
          "",
          "Nếu cần hỗ trợ, vui lòng liên hệ đội ngũ PAniverseDeutsch và cung cấp mã đơn hàng.",
        ].join("\n"),
        html: buildStudentOrderRejectedHtml({
          orderCode,
          courseTitle,
          ...(amount ? { amount } : {}),
          reason,
          ...(orderUrl ? { orderUrl } : {}),
        }),
      };
    }

    if (
      job.templateType === "ORDER_APPROVED_STUDENT" ||
      job.templateType === "RENEWAL_APPROVED_STUDENT"
    ) {
      const recipient = job.recipientEmail;
      if (!recipient) throw new MissingRecipientError();
      const isRenewal = job.templateType === "RENEWAL_APPROVED_STUDENT";
      const courseTitle = requiredText(data.courseTitle);
      const orderCode = data.orderCode
        ? requiredText(data.orderCode)
        : undefined;
      const durationMonths = requiredText(data.durationMonths);
      const activatedAt = data.activatedAt
        ? formatEmailDate(requiredText(data.activatedAt))
        : undefined;
      const expiresAt = formatEmailDate(requiredText(data.expiresAt));
      const relativeUrl = requiredText(data.learningUrl);
      const learningUrl = relativeUrl.startsWith("http")
        ? relativeUrl
        : `${this.frontendBaseUrl}${relativeUrl}`;
      const title = isRenewal
        ? "Gia hạn khóa học đã được duyệt"
        : "Quyền học đã được kích hoạt";
      const intro = isRenewal
        ? "Thời hạn học của bạn đã được gia hạn thành công."
        : "Thanh toán đã được xác nhận và quyền truy cập khóa học đã sẵn sàng.";
      return {
        to: [recipient],
        subject: `[PAniverseDeutsch] ${title} · ${courseTitle}`,
        text: [
          "PAniverseDeutsch",
          title.toUpperCase(),
          "",
          intro,
          `Khóa học: ${courseTitle}`,
          ...(orderCode ? [`Mã đơn hàng: ${orderCode}`] : []),
          `Thời hạn: ${durationMonths} tháng`,
          ...(activatedAt ? [`Bắt đầu: ${activatedAt}`] : []),
          `Hết hạn: ${expiresAt}`,
          ...(this.frontendBaseUrl ? [`Mở khóa học: ${learningUrl}`] : []),
        ].join("\n"),
        html: buildStudentNotificationHtml({
          badge: isRenewal ? "ĐÃ GIA HẠN" : "ĐÃ XÁC NHẬN",
          badgeTone: "success",
          title,
          intro,
          details: [
            { label: "Khóa học", value: courseTitle },
            ...(orderCode ? [{ label: "Mã đơn hàng", value: orderCode }] : []),
            { label: "Thời hạn", value: `${durationMonths} tháng` },
            ...(activatedAt ? [{ label: "Bắt đầu", value: activatedAt }] : []),
            { label: "Hết hạn", value: expiresAt },
          ],
          ...(this.frontendBaseUrl
            ? { action: { label: "Mở khóa học", url: learningUrl } }
            : {}),
          note: "Bạn có thể đăng nhập vào tài khoản để bắt đầu học. Nếu cần hỗ trợ, vui lòng cung cấp mã đơn hàng khi liên hệ với chúng tôi.",
        }),
      };
    }

    if (job.templateType === "ORDER_CANCELLED_STUDENT") {
      if (!job.recipientEmail) throw new MissingRecipientError();
      const orderCode = requiredText(data.orderCode);
      const courseTitle = requiredText(data.courseTitle);
      const reason = data.reason ? requiredText(data.reason) : undefined;
      const reconciliationOutcome = data.reconciliationOutcome
        ? requiredText(data.reconciliationOutcome)
        : undefined;
      const orderUrl =
        this.frontendBaseUrl && data.orderId
          ? `${this.frontendBaseUrl}/student/orders/${encodeURIComponent(requiredText(data.orderId))}`
          : undefined;
      return {
        to: [job.recipientEmail],
        subject: `[PAniverseDeutsch] Đơn hàng đã được hủy · ${orderCode}`,
        text: [
          "PAniverseDeutsch",
          "ĐƠN HÀNG ĐÃ ĐƯỢC HỦY",
          "",
          `Đơn ${orderCode} của khóa học ${courseTitle} đã được hủy.`,
          ...(reason ? [`Lý do: ${reason}`] : []),
          ...(reconciliationOutcome
            ? [`Kết quả đối soát: ${reconciliationOutcome}`]
            : []),
          "Nếu bạn đã chuyển khoản, vui lòng liên hệ hỗ trợ và cung cấp minh chứng giao dịch.",
          ...(orderUrl ? [`Xem chi tiết đơn hàng: ${orderUrl}`] : []),
        ].join("\n"),
        html: buildStudentNotificationHtml({
          badge: "ĐÃ HỦY",
          badgeTone: "danger",
          title: "Đơn hàng đã được hủy",
          intro: `Đơn hàng cho khóa học ${courseTitle} không còn chờ xử lý.`,
          details: [
            { label: "Khóa học", value: courseTitle },
            { label: "Mã đơn hàng", value: orderCode },
            ...(reconciliationOutcome
              ? [{ label: "Kết quả đối soát", value: reconciliationOutcome }]
              : []),
          ],
          ...(reason ? { reason } : {}),
          ...(orderUrl
            ? { action: { label: "Xem chi tiết đơn hàng", url: orderUrl } }
            : {}),
          note: "Nếu bạn đã chuyển khoản, hãy liên hệ đội ngũ hỗ trợ và cung cấp mã đơn cùng minh chứng giao dịch.",
        }),
      };
    }

    if (
      job.templateType === "ENROLLMENT_GRANTED_STUDENT" ||
      job.templateType === "ENROLLMENT_REVOKED_STUDENT" ||
      job.templateType === "ENROLLMENT_RESTORED_STUDENT" ||
      job.templateType === "ENROLLMENT_EXTENDED_STUDENT"
    ) {
      if (!job.recipientEmail) throw new MissingRecipientError();
      const courseTitle = requiredText(data.courseTitle);
      const configByType = {
        ENROLLMENT_GRANTED_STUDENT: {
          badge: "ĐÃ CẤP QUYỀN",
          badgeTone: "success",
          title: "Quyền học đã được cấp",
          intro: `Bạn đã được cấp quyền truy cập khóa học ${courseTitle}.`,
          subject: "Quyền truy cập khóa học đã được cấp",
        },
        ENROLLMENT_REVOKED_STUDENT: {
          badge: "CẦN LƯU Ý",
          badgeTone: "danger",
          title: "Quyền truy cập đã bị thu hồi",
          intro: `Quyền truy cập khóa học ${courseTitle} đã được cập nhật.`,
          subject: "Quyền truy cập khóa học đã được cập nhật",
        },
        ENROLLMENT_RESTORED_STUDENT: {
          badge: "ĐÃ KHÔI PHỤC",
          badgeTone: "success",
          title: "Quyền học đã được khôi phục",
          intro: `Quyền truy cập khóa học ${courseTitle} đã hoạt động trở lại.`,
          subject: "Quyền truy cập khóa học đã được khôi phục",
        },
        ENROLLMENT_EXTENDED_STUDENT: {
          badge: "ĐÃ GIA HẠN",
          badgeTone: "info",
          title: "Thời hạn học đã được gia hạn",
          intro: `Thời hạn truy cập khóa học ${courseTitle} đã được cập nhật.`,
          subject: "Thời hạn học đã được gia hạn",
        },
      } as const;
      const config = configByType[job.templateType];
      const durationMonths = data.durationMonths
        ? requiredText(data.durationMonths)
        : undefined;
      const expiresAt = data.expiresAt
        ? formatEmailDate(requiredText(data.expiresAt))
        : undefined;
      const reason = data.reason ? requiredText(data.reason) : undefined;
      return {
        to: [job.recipientEmail],
        subject: `[PAniverseDeutsch] ${config.subject} · ${courseTitle}`,
        text: [
          "PAniverseDeutsch",
          config.title.toUpperCase(),
          "",
          config.intro,
          ...(durationMonths ? [`Thời hạn: ${durationMonths} tháng`] : []),
          ...(expiresAt ? [`Hết hạn: ${expiresAt}`] : []),
          ...(reason ? [`Lý do: ${reason}`] : []),
        ].join("\n"),
        html: buildStudentNotificationHtml({
          badge: config.badge,
          badgeTone: config.badgeTone,
          title: config.title,
          intro: config.intro,
          details: [
            { label: "Khóa học", value: courseTitle },
            ...(durationMonths
              ? [{ label: "Thời hạn", value: `${durationMonths} tháng` }]
              : []),
            ...(expiresAt ? [{ label: "Hết hạn", value: expiresAt }] : []),
          ],
          ...(reason ? { reason } : {}),
          note: "Đây là email tự động từ PAniverseDeutsch. Nếu cần hỗ trợ, vui lòng liên hệ đội ngũ hỗ trợ của chúng tôi.",
        }),
      };
    }

    throw new Error("Unsupported notification template.");
  }
}

class MissingRecipientError extends Error {
  readonly code = "NO_ACTIVE_EMAIL_RECIPIENT";
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("Invalid email template data.");
  return value as Record<string, unknown>;
}

function requiredText(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number")
    throw new Error("Invalid email template value.");
  return String(value)
    .replace(/[\r\n]/g, " ")
    .slice(0, 1000);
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

function formatVndAmount(value: string): string {
  return /^\d+$/.test(value)
    ? `${value.replace(/\B(?=(\d{3})+(?!\d))/g, ".")} ₫`
    : `${value} VND`;
}

function formatEmailDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(date);
}

function emailDetailRow(label: string, value: string): string {
  return `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid #e5eef0;color:#60747c;font-size:13px;line-height:20px;width:38%;vertical-align:top;">${escapeHtml(label)}</td>
      <td style="padding:12px 0;border-bottom:1px solid #e5eef0;color:#203039;font-size:14px;font-weight:600;line-height:20px;text-align:right;vertical-align:top;word-break:break-word;">${escapeHtml(value)}</td>
    </tr>`;
}

function buildAdminTransferNotificationHtml(input: {
  orderCode: string;
  studentName: string;
  studentEmail: string;
  courseTitle: string;
  amount: string;
  bankName: string;
  accountNumber: string;
  transferContent: string;
  submittedAt: string;
  attemptNumber?: string;
  reviewUrl: string;
}): string {
  const attemptRow = input.attemptNumber
    ? emailDetailRow("Lần xác nhận", input.attemptNumber)
    : "";
  const preheader = `Giao dịch ${input.orderCode} đang chờ Admin đối soát.`;

  return `
<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(preheader)}</title>
  </head>
  <body style="margin:0;background:#f4f9fa;color:#203039;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f9fa;">
      <tr>
        <td align="center" style="padding:28px 12px 40px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#ffffff;border:1px solid #dce9eb;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;background:#006b70;color:#ffffff;">
                <div style="font-size:20px;font-weight:700;letter-spacing:.2px;">PAniverseDeutsch</div>
                <div style="margin-top:7px;color:#c9f2f0;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Thông báo quản trị</div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <div style="display:inline-block;padding:7px 11px;border-radius:999px;background:#fff1d8;color:#8a5a00;font-size:12px;font-weight:700;">● Chờ đối soát</div>
                <h1 style="margin:18px 0 10px;color:#203039;font-size:25px;line-height:34px;">Có giao dịch cần kiểm tra</h1>
                <p style="margin:0;color:#60747c;font-size:15px;line-height:24px;">Học viên đã gửi xác nhận chuyển khoản. Vui lòng đối soát giao dịch trong ngân hàng trước khi phê duyệt quyền học.</p>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;border:1px solid #f2cbd8;border-radius:14px;background:#fff7fa;">
                  <tr>
                    <td style="padding:18px 20px;">
                      <div style="color:#8b6470;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Số tiền cần đối soát</div>
                      <div style="margin-top:5px;color:#006b70;font-size:28px;font-weight:700;line-height:36px;">${escapeHtml(input.amount)}</div>
                      <div style="margin-top:4px;color:#60747c;font-size:13px;">Mã đơn: <strong style="color:#203039;">${escapeHtml(input.orderCode)}</strong></div>
                    </td>
                  </tr>
                </table>

                <h2 style="margin:28px 0 4px;color:#203039;font-size:17px;line-height:25px;">Thông tin giao dịch</h2>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  ${emailDetailRow("Học viên", `${input.studentName} (${input.studentEmail})`)}
                  ${emailDetailRow("Khóa học", input.courseTitle)}
                  ${emailDetailRow("Ngân hàng nhận", input.bankName)}
                  ${emailDetailRow("Số tài khoản", input.accountNumber)}
                  ${emailDetailRow("Nội dung chuyển khoản", input.transferContent)}
                  ${emailDetailRow("Khách xác nhận lúc", input.submittedAt)}
                  ${attemptRow}
                </table>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:28px;">
                  <tr>
                    <td align="center">
                      <a href="${escapeHtml(input.reviewUrl)}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:#006b70;color:#ffffff;font-size:15px;font-weight:700;line-height:22px;text-decoration:none;">Xem và duyệt giao dịch</a>
                    </td>
                  </tr>
                </table>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:22px;background:#f4f9fa;border-radius:12px;">
                  <tr>
                    <td style="padding:14px 16px;color:#60747c;font-size:12px;line-height:19px;">Nút trên chỉ mở trang chi tiết giao dịch. Hệ thống không tự động phê duyệt thanh toán.</td>
                  </tr>
                </table>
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

function buildStudentOrderRejectedHtml(input: {
  orderCode: string;
  courseTitle: string;
  amount?: string;
  reason: string;
  orderUrl?: string;
}): string {
  const preheader = `Cập nhật xác nhận thanh toán cho đơn ${input.orderCode}.`;
  const amountBlock = input.amount
    ? `
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;border:1px solid #f2cbd8;border-radius:14px;background:#fff7fa;">
                  <tr>
                    <td style="padding:18px 20px;">
                      <div style="color:#8b6470;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Số tiền đơn hàng</div>
                      <div style="margin-top:5px;color:#006b70;font-size:27px;font-weight:700;line-height:36px;">${escapeHtml(input.amount)}</div>
                    </td>
                  </tr>
                </table>`
    : "";
  const actionBlock = input.orderUrl
    ? `
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:28px;">
                  <tr>
                    <td align="center">
                      <a href="${escapeHtml(input.orderUrl)}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:#006b70;color:#ffffff;font-size:15px;font-weight:700;line-height:22px;text-decoration:none;">Mở đơn hàng và gửi lại</a>
                    </td>
                  </tr>
                </table>`
    : "";

  return `
<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(preheader)}</title>
  </head>
  <body style="margin:0;background:#f4f9fa;color:#203039;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f9fa;">
      <tr>
        <td align="center" style="padding:28px 12px 40px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#ffffff;border:1px solid #dce9eb;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;background:#006b70;color:#ffffff;">
                <div style="font-size:20px;font-weight:700;letter-spacing:.2px;">PAniverseDeutsch</div>
                <div style="margin-top:7px;color:#c9f2f0;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Cập nhật đơn hàng</div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <div style="display:inline-block;padding:7px 11px;border-radius:999px;background:#fff1d8;color:#8a5a00;font-size:12px;font-weight:700;">● Cần kiểm tra lại</div>
                <h1 style="margin:18px 0 10px;color:#203039;font-size:25px;line-height:34px;">Thanh toán chưa được xác nhận</h1>
                <p style="margin:0;color:#60747c;font-size:15px;line-height:24px;">Yêu cầu xác nhận thanh toán cho khóa học của bạn chưa được chấp nhận. Bạn có thể kiểm tra lại giao dịch và gửi minh chứng mới.</p>

                ${amountBlock}

                <h2 style="margin:28px 0 4px;color:#203039;font-size:17px;line-height:25px;">Thông tin đơn hàng</h2>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  ${emailDetailRow("Khóa học", input.courseTitle)}
                  ${emailDetailRow("Mã đơn hàng", input.orderCode)}
                </table>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;border-left:4px solid #d95d7a;background:#fff7fa;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <div style="color:#8b6470;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Lý do cần kiểm tra lại</div>
                      <div style="margin-top:7px;color:#203039;font-size:15px;line-height:24px;">${escapeHtml(input.reason)}</div>
                    </td>
                  </tr>
                </table>

                <h2 style="margin:28px 0 8px;color:#203039;font-size:17px;line-height:25px;">Bạn cần làm gì tiếp theo?</h2>
                <ol style="margin:0;padding-left:22px;color:#60747c;font-size:14px;line-height:24px;">
                  <li>Kiểm tra lại số tiền, nội dung và tài khoản nhận.</li>
                  <li>Tải lên ảnh minh chứng chuyển khoản mới nếu cần.</li>
                  <li>Gửi lại yêu cầu để đội ngũ hỗ trợ kiểm tra.</li>
                </ol>

                ${actionBlock}

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:22px;background:#f4f9fa;border-radius:12px;">
                  <tr>
                    <td style="padding:14px 16px;color:#60747c;font-size:12px;line-height:19px;">Nếu cần hỗ trợ, hãy cung cấp mã đơn <strong style="color:#203039;">${escapeHtml(input.orderCode)}</strong> khi liên hệ PAniverseDeutsch.</td>
                  </tr>
                </table>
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

function buildStudentNotificationHtml(input: {
  badge: string;
  badgeTone: "success" | "info" | "danger";
  title: string;
  intro: string;
  details: Array<{ label: string; value: string }>;
  reason?: string;
  action?: { label: string; url: string };
  note?: string;
}): string {
  const toneStyles = {
    success: { background: "#e8f7f2", color: "#08745f" },
    info: { background: "#e8f1ff", color: "#245ca8" },
    danger: { background: "#fff0f2", color: "#b53b50" },
  } as const;
  const tone = toneStyles[input.badgeTone];
  const preheader = `${input.title} · PAniverseDeutsch`;
  const reasonBlock = input.reason
    ? `
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;border-left:4px solid #d95d7a;background:#fff7fa;">
                  <tr>
                    <td style="padding:16px 18px;">
                      <div style="color:#8b6470;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;">Thông tin bổ sung</div>
                      <div style="margin-top:7px;color:#203039;font-size:15px;line-height:24px;">${escapeHtml(input.reason)}</div>
                    </td>
                  </tr>
                </table>`
    : "";
  const actionBlock = input.action
    ? `
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:28px;">
                  <tr>
                    <td align="center">
                      <a href="${escapeHtml(input.action.url)}" style="display:inline-block;padding:14px 24px;border-radius:10px;background:#006b70;color:#ffffff;font-size:15px;font-weight:700;line-height:22px;text-decoration:none;">${escapeHtml(input.action.label)}</a>
                    </td>
                  </tr>
                </table>`
    : "";
  const noteBlock = input.note
    ? `
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:22px;background:#f4f9fa;border-radius:12px;">
                  <tr>
                    <td style="padding:14px 16px;color:#60747c;font-size:12px;line-height:19px;">${escapeHtml(input.note)}</td>
                  </tr>
                </table>`
    : "";

  return `
<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(preheader)}</title>
  </head>
  <body style="margin:0;background:#f4f9fa;color:#203039;font-family:Arial,Helvetica,sans-serif;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f4f9fa;">
      <tr>
        <td align="center" style="padding:28px 12px 40px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background:#ffffff;border:1px solid #dce9eb;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;background:#006b70;color:#ffffff;">
                <div style="font-size:20px;font-weight:700;letter-spacing:.2px;">PAniverseDeutsch</div>
                <div style="margin-top:7px;color:#c9f2f0;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">Thông báo tài khoản</div>
              </td>
            </tr>
            <tr>
              <td style="padding:32px;">
                <div style="display:inline-block;padding:7px 11px;border-radius:999px;background:${tone.background};color:${tone.color};font-size:12px;font-weight:700;">● ${escapeHtml(input.badge)}</div>
                <h1 style="margin:18px 0 10px;color:#203039;font-size:25px;line-height:34px;">${escapeHtml(input.title)}</h1>
                <p style="margin:0;color:#60747c;font-size:15px;line-height:24px;">${escapeHtml(input.intro)}</p>

                <h2 style="margin:28px 0 4px;color:#203039;font-size:17px;line-height:25px;">Thông tin chi tiết</h2>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  ${input.details.map((detail) => emailDetailRow(detail.label, detail.value)).join("")}
                </table>

                ${reasonBlock}
                ${actionBlock}
                ${noteBlock}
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
