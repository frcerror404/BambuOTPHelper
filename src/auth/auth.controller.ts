import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginLimiter } from './login-limiter';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly limiter: LoginLimiter,
  ) {}

  @Post('login')
  login(
    @Body('username') username: string,
    @Body('password') password: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const address = req.ip || 'unknown';
    if (this.limiter.isBlocked(address)) {
      throw new HttpException(
        'Too many failed logins. Try again in a few minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    if (!this.authService.validateCredentials(username, password)) {
      this.limiter.recordFailure(address);
      throw new UnauthorizedException('Invalid credentials');
    }

    this.limiter.recordSuccess(address);
    const token = this.authService.issueToken(username);

    res.cookie(this.authService.tokenCookieName, token, this.authService.getCookieOptions(req.secure));

    return {
      token,
      expiresInSeconds: this.authService.sessionSeconds,
    };
  }

  @UseGuards(AuthGuard)
  @Get('me')
  me() {
    return { ok: true };
  }
}
