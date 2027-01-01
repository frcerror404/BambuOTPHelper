import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { numberFromEnv } from '../config';
import { OtpService } from '../otp/otp.service';

const MIN_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;

/**
 * Watches the inbox for Bambu emails.
 *
 * Progress is tracked by message UID rather than by message count, so deleting mail
 * never hides a new message, and anything that arrives while disconnected is picked
 * up after reconnecting.
 */
@Injectable()
export class ImapService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ImapService.name);
  private readonly pollMs = numberFromEnv(process.env.IMAP_POLL_SECONDS, 30) * 1000;
  private client?: ImapFlow;
  private stopped = false;
  private wake?: () => void;
  private lastUid?: number;
  private uidValidity?: bigint;

  constructor(private readonly otpService: OtpService) {}

  onModuleInit() {
    void this.run();
  }

  async onModuleDestroy() {
    this.stopped = true;
    this.wake?.();
    this.client?.close();
  }

  private async run() {
    let retryMs = MIN_RETRY_MS;

    while (!this.stopped) {
      try {
        await this.connect();
        retryMs = MIN_RETRY_MS;
        await this.watch();
      } catch (error) {
        if (!this.stopped) {
          const detail = error as Error & { responseText?: string };
          this.logger.error(`IMAP error: ${detail.responseText || detail.message}`);
        }
      }

      this.client?.close();
      this.client = undefined;
      if (this.stopped) return;

      this.logger.log(`Reconnecting to IMAP in ${retryMs / 1000}s`);
      await this.sleep(retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }
  }

  private async connect() {
    const client = this.createClient();
    this.client = client;

    client.on('error', (error: Error) => {
      this.logger.warn(`IMAP connection problem: ${error.message}`);
    });
    client.on('close', () => this.wake?.());
    client.on('exists', () => this.wake?.());

    await client.connect();
    const mailbox = await client.mailboxOpen('INBOX', { readOnly: true });

    // On first start (or if the server renumbered the mailbox) only look at new mail.
    if (this.lastUid === undefined || this.uidValidity !== mailbox.uidValidity) {
      this.lastUid = mailbox.uidNext - 1;
      this.uidValidity = mailbox.uidValidity;
    }

    this.logger.log('Connected to IMAP and watching INBOX');
  }

  /** Checks on every new-mail notification, and on a timer in case one is missed. */
  private async watch() {
    while (!this.stopped && this.client?.usable) {
      // Listen for the next notification before checking, so none slips in between.
      const next = this.sleep(this.pollMs);
      await this.checkForNewMail(this.client);
      void this.client.idle().catch(() => this.wake?.());
      await next;
    }
  }

  private async checkForNewMail(client: ImapFlow) {
    const firstNew = (this.lastUid ?? 0) + 1;
    const candidates: { uid: number; receivedAt: Date; isBambu: boolean }[] = [];

    // Read only the headers first; the body is fetched for Bambu emails alone.
    for await (const message of client.fetch(
      `${firstNew}:*`,
      { uid: true, envelope: true, internalDate: true },
      { uid: true },
    )) {
      // "N:*" always returns the newest message, even when its UID is below N.
      if (message.uid < firstNew) continue;

      const from = (message.envelope?.from ?? [])
        .map((address) => `${address.name ?? ''} ${address.address ?? ''}`)
        .join(' ');
      candidates.push({
        uid: message.uid,
        receivedAt: new Date(message.internalDate ?? Date.now()),
        isBambu: isFromBambu(message.envelope?.subject, from),
      });
    }

    candidates.sort((a, b) => a.uid - b.uid);

    for (const { uid, receivedAt, isBambu } of candidates) {
      if (isBambu) {
        const message = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (message && message.source) {
          const code = extractCode((await simpleParser(message.source)).text);
          if (code) {
            this.otpService.setOtp(code, receivedAt);
          } else {
            this.logger.warn('Bambu email received but no 6-digit code found');
          }
        }
      }

      this.lastUid = uid;
    }
  }

  protected createClient(): ImapFlow {
    return new ImapFlow({
      host: process.env.IMAP_HOST || 'imap.gmail.com',
      port: numberFromEnv(process.env.IMAP_PORT, 993),
      secure: true,
      auth: {
        user: process.env.GMAIL_USER ?? '',
        pass: normalizeAppPassword(process.env.GMAIL_APP_PASSWORD ?? ''),
      },
      logger: false,
      disableAutoIdle: true,
    });
  }

  /** Waits for the given time, or until this.wake() is called. */
  private sleep(ms: number) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}

/** Google shows app passwords as "abcd efgh ijkl mnop"; the spaces aren't part of it. */
export function normalizeAppPassword(password: string): string {
  return /^[a-z]{4}( [a-z]{4}){3}$/i.test(password) ? password.replace(/ /g, '') : password;
}

export function isFromBambu(subject?: string | null, from?: string): boolean {
  return `${subject || ''} ${from || ''}`.toLowerCase().includes('bambu');
}

export function extractCode(text?: string): string | undefined {
  return text?.match(/\b(\d{6})\b/)?.[1];
}
