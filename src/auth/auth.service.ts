import { Injectable, UnauthorizedException } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { sign, verify, JwtPayload } from 'jsonwebtoken';

import { numberFromEnv } from '../config';

const DEFAULT_SESSION_DAYS = 90;

export interface AuthTokenPayload extends JwtPayload {
  sub: string;
}

@Injectable()
export class AuthService {
  private readonly username = process.env.UI_USERNAME || 'admin';
  private readonly password = process.env.UI_PASSWORD || '';
  // Mixing the login into the signing key means changing it signs every display out.
  private readonly secret: string;
  readonly sessionSeconds =
    numberFromEnv(process.env.SESSION_DAYS, DEFAULT_SESSION_DAYS) * 24 * 60 * 60;
  private readonly cookieName = 'auth_token';

  constructor() {
    const authSecret = process.env.AUTH_SECRET;
    if (!this.password || !authSecret) {
      throw new Error('UI_PASSWORD and AUTH_SECRET must be set');
    }

    this.secret = createHmac('sha256', authSecret)
      .update(JSON.stringify([this.username, this.password]))
      .digest('hex');
  }

  get tokenCookieName() {
    return this.cookieName;
  }

  validateCredentials(username: unknown, password: unknown): boolean {
    if (typeof username !== 'string' || typeof password !== 'string') {
      return false;
    }

    const usernameOk = this.safeEqual(username, this.username);
    const passwordOk = this.safeEqual(password, this.password);
    return usernameOk && passwordOk;
  }

  issueToken(username: string) {
    return sign({ sub: username }, this.secret, {
      expiresIn: Math.floor(this.sessionSeconds),
    });
  }

  verifyToken(token?: string): AuthTokenPayload {
    if (!token) {
      throw new UnauthorizedException('Missing token');
    }

    try {
      return verify(token, this.secret, { algorithms: ['HS256'] }) as AuthTokenPayload;
    } catch (error) {
      throw new UnauthorizedException('Invalid token');
    }
  }

  getCookieOptions(secure: boolean) {
    return {
      httpOnly: true,
      secure,
      sameSite: 'lax' as const,
      maxAge: this.sessionSeconds * 1000,
    };
  }

  extractTokenFromCookie(cookieHeader?: string) {
    if (!cookieHeader) return undefined;

    const cookies = cookieHeader.split(';').map((c) => c.trim());

    for (const cookie of cookies) {
      const [name, ...rest] = cookie.split('=');
      if (name === this.cookieName) {
        return rest.join('=');
      }
    }

    return undefined;
  }

  /** Compares in constant time; hashing first hides the length too. */
  private safeEqual(a: string, b: string) {
    const digest = (value: string) => createHash('sha256').update(value).digest();
    return timingSafeEqual(digest(a), digest(b));
  }
}
