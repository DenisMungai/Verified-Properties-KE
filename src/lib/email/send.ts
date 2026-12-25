import { Resend, type ErrorResponse } from "resend";
import type { EmailContent } from "./templates";

export interface EmailMessage extends EmailContent {
  to: string;
}

export type EmailTransport = (message: EmailMessage) => Promise<void>;

/**
 * The message could not have been sent whoever it was addressed to: no transport, or Resend
 * refusing our sender or credential. A background job that sees this must not spend one of a
 * reminder's or a delivery's attempts on it (prompt `reminder-email-attempt-guard`).
 */
export abstract class EmailUnavailableError extends Error {}

export class EmailNotConfiguredError extends EmailUnavailableError {
  constructor() {
    super("Email is not configured (RESEND_API_KEY, EMAIL_FROM).");
    this.name = "EmailNotConfiguredError";
  }
}

export type ResendErrorCode = ErrorResponse["name"];

/**
 * Resend codes that say nothing about the recipient: the credential, the sender address or our
 * account's capacity. Retrying the same message later can only start working after a configuration
 * change, so these never count as an attempt. `validation_error` is what Resend returns for an
 * unverified sending domain; it can also mean a malformed payload, and treating that as
 * unavailable costs at most one extra try per run inside the due window — the safer way to be
 * wrong. Every other code (a bad address, an attachment, Resend's own 500s) stays a real attempt.
 */
const SENDER_UNAVAILABLE_CODES = [
  "missing_api_key",
  "invalid_api_key",
  "restricted_api_key",
  "invalid_access",
  "invalid_from_address",
  "validation_error",
  "security_error",
  "monthly_quota_exceeded",
  "daily_quota_exceeded",
  "rate_limit_exceeded",
] as const satisfies readonly ResendErrorCode[];

export function isSenderUnavailableCode(code: string): boolean {
  return (SENDER_UNAVAILABLE_CODES as readonly string[]).includes(code);
}

export class EmailSenderUnavailableError extends EmailUnavailableError {
  constructor(readonly code: ResendErrorCode) {
    super(`Resend refused the sender: ${code}`);
    this.name = "EmailSenderUnavailableError";
  }
}

/** True when nothing was sent and nothing could have been: the caller must not spend an attempt. */
export function isEmailUnavailable(error: unknown): error is EmailUnavailableError {
  return error instanceof EmailUnavailableError;
}

/** "wanjiru@example.com" -> "w•••@example.com" for logs. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email[0]}•••${email.slice(at)}`;
}

/** The first http(s) link in a plain-text email, for the development console. */
function firstLink(text: string): string | undefined {
  return /https?:\/\/\S+/.exec(text)?.[0];
}

interface TransportConfig {
  resendApiKey?: string;
  emailFrom?: string;
  nodeEnv?: string;
  log?: (line: string) => void;
}

/**
 * Resend when configured. In development without it, the email is printed to the server console
 * (recipient masked, link shown) so sign-up can be tested. Production refuses to send.
 */
/**
 * Whether `createTransport` with the same settings returns a sender that can deliver: Resend when
 * configured, or development's console transport. False only where production has no settings, and
 * then every send raises `EmailNotConfiguredError`, so a job should not claim work it cannot do.
 */
export function emailReady({ resendApiKey, emailFrom, nodeEnv = process.env.NODE_ENV }: Omit<TransportConfig, "log">): boolean {
  return Boolean(resendApiKey && emailFrom) || nodeEnv !== "production";
}

export function createTransport({
  resendApiKey,
  emailFrom,
  nodeEnv = process.env.NODE_ENV,
  log = console.info,
}: TransportConfig): EmailTransport {
  if (resendApiKey && emailFrom) {
    const resend = new Resend(resendApiKey);
    return async (message) => {
      const { error } = await resend.emails.send({
        from: emailFrom,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
      });
      if (error) {
        if (isSenderUnavailableCode(error.name)) throw new EmailSenderUnavailableError(error.name);
        throw new Error(`Resend rejected the email: ${error.name}`);
      }
    };
  }
  if (nodeEnv === "production") {
    return async () => {
      throw new EmailNotConfiguredError();
    };
  }
  return async (message) => {
    log(
      [
        "",
        "──── Development email (RESEND_API_KEY not set) ────",
        `To:      ${maskEmail(message.to)}`,
        `Subject: ${message.subject}`,
        `Link:    ${firstLink(message.text) ?? "(none)"}`,
        "────────────────────────────────────────────────────",
        "",
      ].join("\n"),
    );
  };
}
