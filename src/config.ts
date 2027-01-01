/** Settings shared by several modules. Everything is read from environment variables. */

const PLACEHOLDER_SECRETS = new Set([
  'password',
  'changeme',
  'change-me',
  'change-me-secret',
  'supersecretkey',
]);

export const MIN_SECRET_LENGTH = 32;

/** The web viewer, REST endpoint and WebSockets are on unless explicitly disabled. */
export function isWebEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.OTP_CONTROLLERS_ENABLED || 'true').toLowerCase() === 'true';
}

export function numberFromEnv(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return value && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Returns a list of problems that must be fixed before the service can start. */
export function findConfigProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];

  if (!env.GMAIL_USER) problems.push('GMAIL_USER is not set');
  if (!env.GMAIL_APP_PASSWORD) problems.push('GMAIL_APP_PASSWORD is not set');

  if (isWebEnabled(env)) {
    const password = env.UI_PASSWORD || '';
    const secret = env.AUTH_SECRET || '';

    if (!password) {
      problems.push('UI_PASSWORD is not set');
    } else if (PLACEHOLDER_SECRETS.has(password.toLowerCase())) {
      problems.push('UI_PASSWORD is a well-known default; choose another');
    }

    if (secret.length < MIN_SECRET_LENGTH) {
      problems.push(
        `AUTH_SECRET must be at least ${MIN_SECRET_LENGTH} characters (generate one with: openssl rand -hex 32)`,
      );
    }
  }

  return problems;
}
