// import {
//   ArgumentsHost,
//   Catch,
//   ExceptionFilter,
//   HttpException,
//   HttpStatus,
//   Logger,
// } from '@nestjs/common';
// import { HttpAdapterHost } from '@nestjs/core';
// import {
//   TErrorSource,
//   TGenericErrorResponse,
// } from '../interface/errors.interface';
// import { ValidationError } from 'class-validator';
// import handleDublicateError from '../errors/handleDublicateError';
// import handlePipeError from '../errors/handlePipeError';
// import handleValidationError from '../errors/handleValidationError';
// import handleCastError from '../errors/handleCastError';
// import { JsonWebTokenError } from '@nestjs/jwt';
// import handleJwtError from '../errors/handleJwtError';
// import { SESServiceException } from '@aws-sdk/client-ses';
// import { AxiosError } from 'axios';
// import handleAxiosError from '../errors/handleAxiosError';

// @Catch()
// export class AllExceptionsFilter implements ExceptionFilter {
//   private readonly logger = new Logger();

//   constructor(private readonly httpAdapterHost: HttpAdapterHost,
//   ) { }

//   catch(exception: any, host: ArgumentsHost) {
//     try {
//       const { httpAdapter } = this.httpAdapterHost;
//       const ctx = host.switchToHttp();
//       const request = ctx.getRequest();

//       let httpStatus = HttpStatus.INTERNAL_SERVER_ERROR;
//       let message = exception?.message || 'Something went wrong';
//       let errorInfo = exception?.options || {};
//       let errorSources: TErrorSource[] = [
//         {
//           path: '',
//           message: 'Something went wrong',
//         },
//       ];
//       if (exception?.code === 11000) {
//         const simplify = handleDublicateError(exception);
//         httpStatus = simplify.statusCode;
//         message = simplify.message;
//         errorSources = simplify?.errorSource;
//       } else if (
//         Array.isArray(exception) &&
//         exception.every((err) => err instanceof ValidationError)
//       ) {
//         const simplify = handlePipeError(exception);
//         httpStatus = simplify.statusCode;
//         message = simplify?.message;
//         errorSources = simplify?.errorSource;
//       } else if (exception?.name === 'ValidationError') {
//         const simplify = handleValidationError(exception);
//         httpStatus = simplify.statusCode;
//         message = simplify?.message;
//         errorSources = simplify?.errorSource;
//       } else if (exception?.name === 'CastError') {
//         const simplify = handleCastError(exception);
//         httpStatus = simplify.statusCode;
//         message = simplify?.message;
//         errorSources = simplify?.errorSource;
//       } else if (exception instanceof JsonWebTokenError) {
//         const simplify = handleJwtError(exception);
//         httpStatus = simplify.statusCode;
//         message = simplify?.message;
//         errorSources = simplify?.errorSource;
//       } else if (exception instanceof SESServiceException) {
//         httpStatus = HttpStatus.INTERNAL_SERVER_ERROR;
//         message = 'Something went wrong';
//         errorSources = [
//           {
//             path: '',
//             message: 'Something went wrong',
//           },
//         ]
//       } else if (exception instanceof HttpException) {
//         httpStatus = exception.getStatus();
//         message = exception.message;
//         errorSources = [
//           {
//             path: '',
//             message: exception.message,
//           },
//         ]
//       } else if(exception instanceof AxiosError) {
//         const simplify = handleAxiosError(exception);
//         httpStatus = simplify.statusCode;
//         message = simplify?.message;
//         errorSources = simplify?.errorSource;
//       }



//       const responseBody: TGenericErrorResponse = {
//         statusCode: httpStatus,
//         message: message,
//         errorInfo: errorInfo,
//         errorSource: errorSources,
//       };

//       // get module name
//       const module = ctx.getRequest().url.split('/')[2];

//       this.logger.error(`Status: ${responseBody.statusCode} {${request.url}} - ${message}`, `${request.method} - ${module?.toUpperCase()}`)

//       const isDev = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'stg';

//       if (isDev) {
//        this.logger.warn('\n\nError Stack: ' + exception.stack );
//       }

//       httpAdapter.reply(
//         ctx.getResponse(),
//         responseBody,
//         responseBody.statusCode || httpStatus,
//       );
//     } catch (error) {
//       this.logger.error('An unexpected error occured in the exception filter', error);
//     }
//   }
// }

import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ValidationError } from 'class-validator';
import { JsonWebTokenError } from '@nestjs/jwt';
import { SESServiceException } from '@aws-sdk/client-ses';
import { AxiosError } from 'axios';

import {
  TErrorSource,
  TGenericErrorResponse,
} from '../interface/errors.interface';

import handleDublicateError from '../errors/handleDublicateError';
import handlePipeError from '../errors/handlePipeError';
import handleValidationError from '../errors/handleValidationError';
import handleCastError from '../errors/handleCastError';
import handleJwtError from '../errors/handleJwtError';
import handleAxiosError from '../errors/handleAxiosError';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger();

  constructor(private readonly httpAdapterHost: HttpAdapterHost) { }

  catch(exception: any, host: ArgumentsHost) {
    try {
      const { httpAdapter } = this.httpAdapterHost;
      const ctx = host.switchToHttp();
      const request = ctx.getRequest();

      let httpStatus = HttpStatus.INTERNAL_SERVER_ERROR;
      let message = exception?.message || 'Something went wrong';
      let errorInfo: unknown = exception?.options || {};
      let errorSources: TErrorSource[] = [
        {
          path: '',
          message: 'Something went wrong',
        },
      ];

      // Mongo duplicate key
      if (exception?.code === 11000) {
        const simplify = handleDublicateError(exception);
        httpStatus = simplify.statusCode;
        message = simplify.message;
        errorSources = simplify.errorSource;

        // Raw ValidationError[] (old ValidationPipe style)
      } else if (
        Array.isArray(exception) &&
        exception.every((err) => err instanceof ValidationError)
      ) {
        const simplify = handlePipeError(exception);
        httpStatus = simplify.statusCode;
        message = simplify.message;
        errorSources = simplify.errorSource;

        // Mongoose validation error
      } else if (exception?.name === 'ValidationError') {
        const simplify = handleValidationError(exception);
        httpStatus = simplify.statusCode;
        message = simplify.message;
        errorSources = simplify.errorSource;

        // Mongoose cast error
      } else if (exception?.name === 'CastError') {
        const simplify = handleCastError(exception);
        httpStatus = simplify.statusCode;
        message = simplify.message;
        errorSources = simplify.errorSource;

        // JWT errors
      } else if (exception instanceof JsonWebTokenError) {
        const simplify = handleJwtError(exception);
        httpStatus = simplify.statusCode;
        message = simplify.message;
        errorSources = simplify.errorSource;

        // AWS SES
      } else if (exception instanceof SESServiceException) {
        httpStatus = HttpStatus.INTERNAL_SERVER_ERROR;
        message = 'Something went wrong';
        errorSources = [
          {
            path: '',
            message: 'Something went wrong',
          },
        ];

        // Axios
      } else if (exception instanceof AxiosError) {
        const simplify = handleAxiosError(exception);
        httpStatus = simplify.statusCode;
        message = simplify.message;
        errorSources = simplify.errorSource;

        // Any HttpException (includes your ValidationPipe BadRequestException)
      } else if (exception instanceof HttpException) {
        httpStatus = exception.getStatus();

        const res = exception.getResponse() as any;

        if (typeof res === 'string') {
          // default Nest style: { statusCode, message: string }
          message = res;
        } else if (res && typeof res === 'object') {
          // your ValidationPipe exceptionFactory returns:
          // { message: 'Validation failed', errors: [...] }
          message = res.message || exception.message || 'Request failed';

          // expose the detailed errors in errorInfo so frontend can see them
          if (res.errors) {
            errorInfo = shortened(res.errors);
          }
        } else {
          message = exception.message || 'Request failed';
        }

        errorSources = [
          {
            path: '',
            message,
          },
        ];
      } else if (Number.isInteger(exception?.status) && exception.status >= 400 && exception.status < 500) {
        // body-parser and friends: oversized (413) or unreadable (400) request bodies
        httpStatus = exception.status;
        message = exception.status === 413 ? 'That request is too large.' : 'The request could not be read.';
        errorSources = [{ path: '', message }];
      } else if (exception?.constructor === Error) {
        // a plain `throw new Error('...')` is how services turn down a request on purpose
        httpStatus = HttpStatus.BAD_REQUEST;
        message = exception.message || 'Invalid request';
        errorSources = [{ path: '', message }];
      } else {
        // a real crash: keep the details in the logs, not in the reply
        httpStatus = HttpStatus.INTERNAL_SERVER_ERROR;
        message = 'Something went wrong';
        errorSources = [{ path: '', message }];
      }

      const responseBody: TGenericErrorResponse = {
        statusCode: httpStatus,
        message,
        errorInfo,
        errorSource: errorSources,
      };

      // get module name from URL if you want nice logs
      const module = ctx.getRequest().url.split('/')[2];

      this.logger.error(
        `Status: ${responseBody.statusCode} {${request.url}} - ${exception?.message ?? message}`,
        `${request.method} - ${module?.toUpperCase()}`,
      );

      const isDev =
        process.env.NODE_ENV === 'development' ||
        process.env.NODE_ENV === 'stg';

      if (isDev) {
        this.logger.warn('\n\nError Stack: ' + exception.stack);
      }

      httpAdapter.reply(
        ctx.getResponse(),
        responseBody,
        responseBody.statusCode || httpStatus,
      );
    } catch (error) {
      this.logger.error(
        'An unexpected error occured in the exception filter',
        error as any,
      );
    }
  }
}

/**
 * The details of a turned-down request, with what was sent cut down to size: a 100 KB note that's too long
 * doesn't need sending back in full, and nor do thousands of items.
 */
function shortened(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return v.length > 200 ? v.slice(0, 200) + '…' : v;
  if (depth > 6 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    const out = v.slice(0, 20).map((x) => shortened(x, depth + 1));
    if (v.length > 20) out.push(`…and ${v.length - 20} more`);
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = shortened(x, depth + 1);
  return out;
}
