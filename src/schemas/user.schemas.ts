import { z } from "zod";
import { UserRole } from "../domain/roles.js";

export const listUsersQuerySchema = z.object({
  search: z.string().trim().optional(),
  role: z
    .enum([
      UserRole.ADMIN,
      UserRole.REAL_ESTATE,
      UserRole.SELLER,
      UserRole.ACCOUNT_EXECUTIVE,
    ])
    .optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});

export const userParamsSchema = z.object({
  id: z.string().uuid("ID de usuário inválido"),
});

export const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});
