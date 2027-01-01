import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { connect, MqttClient } from 'mqtt';
import { MqttOtpPayload, OtpPayload } from './otp.types';

const REFRESH_MS = 5000;

/**
 * Publishes codes to MQTT for microcontroller displays. Optional: does nothing
 * unless OTP_MQTT_URL is set.
 *
 * Messages are retained so a display that reboots still gets the current code. While
 * a code is valid it is republished with an updated countdown, then the retained
 * message is cleared, so an old code can never look new.
 */
@Injectable()
export class MqttService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MqttService.name);
  private client?: MqttClient;
  private current?: OtpPayload;
  private refreshTimer?: NodeJS.Timeout;
  private readonly brokerUrl = process.env.OTP_MQTT_URL;
  private readonly topic = process.env.OTP_MQTT_TOPIC || 'bambu/otp';

  onModuleInit() {
    if (!this.brokerUrl) {
      this.logger.log('OTP_MQTT_URL not set; MQTT publishing is off');
      return;
    }

    const allowSelfSigned =
      (process.env.OTP_MQTT_ALLOW_SELF_SIGNED || '').toLowerCase() === 'true';

    this.client = connect(this.brokerUrl, {
      username: process.env.OTP_MQTT_USERNAME || undefined,
      password: process.env.OTP_MQTT_PASSWORD || undefined,
      rejectUnauthorized: !allowSelfSigned,
      // If this service dies, the broker clears the retained code for us.
      will: { topic: this.topic, payload: Buffer.alloc(0), qos: 0, retain: true },
    });

    this.client.on('connect', () => {
      this.logger.log('Connected to MQTT broker');
      this.publishCurrent();
    });

    this.client.on('error', (error: Error) => {
      this.logger.error(`MQTT connection error: ${error.message}`);
    });
  }

  publishOtp(payload: OtpPayload) {
    if (!this.client) return;

    this.current = payload;
    this.publishCurrent();

    if (!this.refreshTimer) {
      this.refreshTimer = setInterval(() => this.publishCurrent(), REFRESH_MS);
    }
  }

  async onModuleDestroy() {
    this.stopRefreshing();
    this.current = undefined;

    if (this.client) {
      this.publishCurrent();
      await this.client.endAsync();
    }
  }

  private publishCurrent() {
    const now = Date.now();
    if (this.current && new Date(this.current.expiresAt).getTime() <= now) {
      this.current = undefined;
      this.stopRefreshing();
    }

    // When the connection comes back, the 'connect' handler publishes the latest state.
    if (!this.client?.connected) return;

    let message = '';
    if (this.current) {
      const payload: MqttOtpPayload = {
        ...this.current,
        ttlSeconds: Math.ceil((new Date(this.current.expiresAt).getTime() - now) / 1000),
        ageSeconds: Math.max(
          0,
          Math.floor((now - new Date(this.current.receivedAt).getTime()) / 1000),
        ),
      };
      message = JSON.stringify(payload);
    }

    this.client.publish(this.topic, message, { retain: true }, (error?: Error | null) => {
      if (error) this.logger.error(`Failed to publish to MQTT: ${error.message}`);
    });
  }

  private stopRefreshing() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = undefined;
  }
}
