import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import type { ApiErrorResponse } from '@starsglu/contracts';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function formatErrorPayload(
  code: string,
  message: string,
  details?: Record<string, unknown>,
): ApiErrorResponse {
  return {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
  };
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, request, reply) => {
    if (err instanceof AppError) {
      return reply
        .code(err.statusCode)
        .send(formatErrorPayload(err.code, err.message, err.details));
    }

    if (
      err instanceof ZodError ||
      (err instanceof Error && err.name === 'ZodError' && Array.isArray((err as ZodError).issues))
    ) {
      const zodErr = err as ZodError;
      const firstIssue = zodErr.issues[0];
      return reply
        .code(400)
        .send(
          formatErrorPayload(
            'VALIDATION_ERROR',
            firstIssue?.message ?? 'Invalid request payload.',
            { issues: zodErr.issues },
          ),
        );
    }

    const fastifyErr = err as FastifyError;
    if (fastifyErr.code === 'FST_REQ_FILE_TOO_LARGE' || fastifyErr.statusCode === 413) {
      return reply
        .code(400)
        .send(
          formatErrorPayload(
            'INVALID_IMAGE_FILE',
            'Uploaded file exceeds the maximum allowed size of 2MB.',
          ),
        );
    }

    if (fastifyErr.validation) {
      return reply
        .code(400)
        .send(formatErrorPayload('VALIDATION_ERROR', fastifyErr.message));
    }

    if (typeof fastifyErr.statusCode === 'number' && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return reply
        .code(fastifyErr.statusCode)
        .send(
          formatErrorPayload(
            fastifyErr.code || `HTTP_${fastifyErr.statusCode}`,
            fastifyErr.message,
          ),
        );
    }

    request.log.error({ err }, 'Unhandled internal error');
    return reply
      .code(500)
      .send(
        formatErrorPayload('INTERNAL_SERVER_ERROR', 'An unexpected internal error occurred.'),
      );
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply
      .code(404)
      .send(formatErrorPayload('NOT_FOUND', 'The requested resource was not found.'));
  });
}
