import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { LLMProviderError } from "../services/llm/llm.types.js";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = "BAD_REQUEST") {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.name = "AppError";
  }
}

export function errorHandler(
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply
): void {
  request.log.error({ err: error }, "Request error");

  if (error instanceof ZodError) {
    reply.status(400).send({
      error: "VALIDATION_ERROR",
      message: "Invalid request parameters",
      details: error.flatten().fieldErrors
    });
    return;
  }

  if (error instanceof AppError) {
    reply.status(error.statusCode).send({
      error: error.code,
      message: error.message
    });
    return;
  }

  if (error instanceof LLMProviderError) {
    reply.status(error.statusCode).send({
      error: error.code,
      message: error.message
    });
    return;
  }

  const fastifyErr = error as FastifyError;
  const statusCode = fastifyErr.statusCode && fastifyErr.statusCode >= 400 ? fastifyErr.statusCode : 500;

  reply.status(statusCode).send({
    error: statusCode >= 500 ? "INTERNAL_SERVER_ERROR" : "REQUEST_ERROR",
    message: statusCode >= 500 ? "An unexpected internal error occurred" : error.message
  });
}
