export interface OtpPayload {
  code: string;
  receivedAt: string;
  expiresAt: string;
}

/** What goes over MQTT. The extra fields let displays without a clock show the right time. */
export interface MqttOtpPayload extends OtpPayload {
  ttlSeconds: number;
  ageSeconds: number;
}
