import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { LoginLimiter } from './login-limiter';

@Module({
  providers: [AuthService, AuthGuard, LoginLimiter],
  controllers: [AuthController],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
