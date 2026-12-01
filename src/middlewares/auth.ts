import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { UserRole } from "../domain/roles.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "./error-handler.js";

type JwtPayload = {
  sub: string;
  role: UserRole;
  realEstateId?: string | null;
};

export async function ensureAuthenticated(request: Request, _response: Response, next: NextFunction) {
  const authHeader = request.headers.authorization;

  if (!authHeader?.startsWith("Bearer ")) {
    throw new AppError(401, "Token ausente");
  }

  const [_, token] = authHeader.split(" ");

  let payload: JwtPayload;
  try {
    payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
  } catch {
    throw new AppError(401, "Token inválido");
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { isActive: true },
  });

  if (!dbUser || !dbUser.isActive) {
    throw new AppError(403, "Usuário inativo ou não encontrado.", "USER_INACTIVE");
  }

  request.user = {
    id: payload.sub,
    role: payload.role,
    realEstateId: payload.realEstateId ?? null,
  };
  next();
}

export function authorize(...roles: UserRole[]) {
  return (request: Request, _response: Response, next: NextFunction) => {
    if (!request.user || !roles.includes(request.user.role)) {
      throw new AppError(403, "Acesso negado");
    }

    next();
  };
}
