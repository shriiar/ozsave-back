// import { HttpAdapterHost, NestFactory, Reflector } from '@nestjs/core';
// import { AppModule } from './app.module';
// import { ConfigService } from '@nestjs/config';
// import { BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';
// import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
// import { AllExceptionsFilter } from './common/exception-filters/all-exceptions.filter';
// import { TransformInterceptor } from './common/interceptors/response.interceptor';
// import { EnvVariables } from './common/config/envConsts';

// async function bootstrap() {
// 	const app = await NestFactory.create(AppModule);
// 	const conf = await app.resolve<ConfigService>(ConfigService);

// 	const prefix = conf.get(EnvVariables.APP_PREFIX, 'api');
// 	app.setGlobalPrefix(prefix);
// 	const port = process.env.PORT || conf.get(EnvVariables.APP_PORT, '3000');
// 	const host = conf.get(EnvVariables.APP_HOST, '0.0.0.0');
// 	const env = conf.get(EnvVariables.NODE_ENV, 'prod');

// 	// app.useGlobalPipes(
// 	// 	new ValidationPipe({
// 	// 		stopAtFirstError: true,
// 	// 		transform: true,
// 	// 		transformOptions: {
// 	// 			enableImplicitConversion: true,
// 	// 		},
// 	// 		exceptionFactory: (errors: ValidationError[]) => {
// 	// 			return new BadRequestException(errors);
// 	// 		},
// 	// 	})
// 	// );

// 	app.useGlobalPipes(
// 		new ValidationPipe({
// 			stopAtFirstError: true,
// 			transform: true,
// 			transformOptions: {
// 				enableImplicitConversion: true,
// 			},
// 			exceptionFactory: (errors: ValidationError[]) => {
// 				const formatted = errors.map(err => ({
// 					property: err.property,
// 					value: err.value,
// 					constraints: err.constraints,
// 				}));

// 				console.error(
// 					'Validation failed:',
// 					JSON.stringify(formatted, null, 2),
// 				);

// 				return new BadRequestException({
// 					message: 'Validation failed',
// 					errors: formatted,
// 				});
// 			},
// 		}),
// 	);

// 	app.setGlobalPrefix(prefix);
// 	app.enableCors();

// 	// Swagger config remove in production
// 	if (env === 'stg' || env === 'dev') {
// 		const config = new DocumentBuilder()
// 			.setTitle('Example Web App API')
// 			.setVersion('1.0')
// 			.addBearerAuth()
// 			.build();
// 		const document = SwaggerModule.createDocument(app, config);
// 		SwaggerModule.setup('api', app, document);
// 	}

// 	// Apply the TransformInterceptor globally
// 	const reflector = app.get(Reflector);
// 	app.useGlobalInterceptors(new TransformInterceptor(reflector));

// 	// Handle all exceptions
// 	const httpAdapterHost = app.get(HttpAdapterHost);
// 	app.useGlobalFilters(new AllExceptionsFilter(httpAdapterHost));

// 	// process.env.PORT for heroku
// 	await app.listen(+port, host);
// }
// bootstrap();


import { HttpAdapterHost, NestFactory, Reflector } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ConfigService } from '@nestjs/config';
import { BadRequestException, ValidationError, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AllExceptionsFilter } from './common/exception-filters/all-exceptions.filter';
import { TransformInterceptor } from './common/interceptors/response.interceptor';
import { EnvVariables } from './common/config/envConsts';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Render sits behind one proxy: read the caller's real IP from X-Forwarded-For
  // so rate limits apply per person, not to the proxy as a whole.
  app.set('trust proxy', 1);
  const conf = await app.resolve<ConfigService>(ConfigService);

  // Anyone who guesses this secret can sign in as anyone, so it must be long and random
  const jwtSecret = String(conf.get(EnvVariables.JWT_ACCESS_SECRET) ?? '');
  if (jwtSecret.length < 32) {
    console.warn('WARNING: JWT_ACCESS_SECRET is shorter than 32 characters. Replace it with a long random value.');
  }

  // Keep your prefix behavior
  const prefix = conf.get(EnvVariables.APP_PREFIX, 'api');
  app.setGlobalPrefix(prefix);

  // Keep your config keys, but make Render-safe:
  // - Render provides process.env.PORT. Always prefer it.
  // - Ensure port is a number.
  const portRaw = process.env.PORT ?? conf.get(EnvVariables.APP_PORT, '3000');
  const port = Number(portRaw);

  // Host: keep your config, but default to 0.0.0.0 (Render-safe)
  const host = conf.get(EnvVariables.APP_HOST, '0.0.0.0');

  // Env: keep your config, but also read standard NODE_ENV.
  // Default stays 'prod' like you had.
  const env =
    process.env.NODE_ENV ?? conf.get(EnvVariables.NODE_ENV, 'prod');

  app.useGlobalPipes(
    new ValidationPipe({
      stopAtFirstError: true,
      transform: true,
      // drop any field a DTO doesn't declare, so nobody can slip in e.g. role or house
      whitelist: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
      exceptionFactory: (errors: ValidationError[]) => {
        // A problem inside a list (one cost of several) sits in children: lift its message up, so the
        // app can say why ("Amount must be at most $1,000,000") instead of just "Validation failed"
        const nested = (err: ValidationError): Record<string, string> | undefined => {
          if (err.constraints) return err.constraints;
          for (const child of err.children ?? []) {
            const found = nested(child);
            if (found) return found;
          }
          return undefined;
        };
        const formatted = errors.map(err => ({
          property: err.property,
          value: err.value,
          constraints: nested(err),
        }));

        console.error('Validation failed:', JSON.stringify(formatted, null, 2));

        return new BadRequestException({
          message: 'Validation failed',
          errors: formatted,
        });
      },
    }),
  );

  // The phone app doesn't use CORS. Only local web dev, plus any origins listed
  // in CORS_ORIGINS (comma-separated), may call the API from a browser.
  const corsOrigins = String(process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // not a browser
      const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      cb(null, local || corsOrigins.includes(origin));
    },
  });

  // Standard security headers. The Swagger page (stg/dev only) needs inline scripts.
  const swaggerOn = env === 'stg' || env === 'dev';
  app.use(helmet({ contentSecurityPolicy: swaggerOn ? false : undefined }));

  // Swagger config remove in production (kept exactly as you wrote)
  if (env === 'stg' || env === 'dev') {
    const config = new DocumentBuilder()
      .setTitle('Example Web App API')
      .setVersion('1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, config);

    // You had 'api' hardcoded. Keeping it hardcoded to not change routing behavior.
    SwaggerModule.setup('api', app, document);
  }

  // Apply the TransformInterceptor globally
  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(new TransformInterceptor(reflector));

  // Handle all exceptions
  const httpAdapterHost = app.get(HttpAdapterHost);
  app.useGlobalFilters(new AllExceptionsFilter(httpAdapterHost));

  // Render/Heroku style port binding works here.
  // IMPORTANT: Bind to 0.0.0.0 to be reachable in container/hosted envs.
  if (!Number.isFinite(port) || port <= 0) {
    throw new Error(`Invalid PORT value: ${portRaw}`);
  }

  await app.listen(port, host);
}
bootstrap();