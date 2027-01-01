import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { join } from 'path';
import { AppModule } from './app.module';
import { findConfigProblems, isWebEnabled } from './config';

async function bootstrap() {
  const problems = findConfigProblems();
  if (problems.length > 0) {
    console.error('Bambu OTP Service cannot start. Fix these settings in .env:');
    problems.forEach((problem) => console.error(`  - ${problem}`));
    process.exit(1);
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: true,
  });
  app.enableShutdownHooks();

  // Only trust X-Forwarded-For when a reverse proxy is really in front of us,
  // otherwise clients could spoof their address to dodge the login rate limit.
  if ((process.env.TRUST_PROXY || '').toLowerCase() === 'true') {
    app.set('trust proxy', 1);
  }

  if (isWebEnabled()) {
    app.useStaticAssets(join(__dirname, 'public'));
  }

  const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  await app.listen(port);
  console.log(`Bambu OTP Service listening on port ${port}`);
}

bootstrap().catch((error) => {
  console.error('Bambu OTP Service failed to start', error);
  process.exit(1);
});
