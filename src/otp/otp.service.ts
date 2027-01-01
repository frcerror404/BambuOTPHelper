import { Injectable, Logger, Optional } from '@nestjs/common';
import { numberFromEnv } from '../config';
import { OtpGateway } from './otp.gateway';
import { PlainWsService } from './plain-ws.service';
import { OtpPayload } from './otp.types';
import { MqttService } from './mqtt.service';

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private lastOtp?: OtpPayload;
  private readonly expirationMinutes = numberFromEnv(process.env.OTP_EXPIRATION_MINUTES, 5);

  constructor(
    private readonly mqttService: MqttService,
    @Optional() private readonly gateway?: OtpGateway,
    @Optional() private readonly plainWs?: PlainWsService,
  ) {}

  setOtp(code: string, receivedAt: Date) {
    const expiresAt = new Date(receivedAt.getTime() + this.expirationMinutes * 60_000);

    if (expiresAt.getTime() <= Date.now()) {
      this.logger.log('Ignoring a code that has already expired');
      return;
    }

    this.lastOtp = {
      code,
      receivedAt: receivedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };

    // Never log the code itself: container logs are often kept and shared.
    this.logger.log(`New code received (expires at ${this.lastOtp.expiresAt})`);

    this.gateway?.broadcastOtp(this.lastOtp);
    this.plainWs?.broadcastOtp(this.lastOtp);
    this.mqttService.publishOtp(this.lastOtp);
  }

  getLastOtp(): OtpPayload | undefined {
    if (this.lastOtp && new Date(this.lastOtp.expiresAt).getTime() <= Date.now()) {
      this.lastOtp = undefined;
    }

    return this.lastOtp;
  }
}
