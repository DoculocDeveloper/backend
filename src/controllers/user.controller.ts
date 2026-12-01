import { Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middlewares/error-handler.js";
import {
  listUsersQuerySchema,
  updateUserStatusSchema,
  userParamsSchema,
} from "../schemas/user.schemas.js";

export class UserController {
  async list(request: Request, response: Response) {
    const query = listUsersQuerySchema.parse(request.query);

    const where: Prisma.UserWhereInput = {};

    if (query.role) {
      where.role = query.role;
    }

    if (query.status === "ACTIVE") {
      where.isActive = true;
    } else if (query.status === "INACTIVE") {
      where.isActive = false;
    }

    if (query.search) {
      const searchDigits = query.search.replace(/\D/g, "");
      where.OR = [
        { name: { contains: query.search, mode: "insensitive" } },
        { email: { contains: query.search, mode: "insensitive" } },
        ...(searchDigits
          ? [
              { cpf: { contains: searchDigits } },
              {
                realEstateProfile: {
                  is: {
                    OR: [
                      { document: { contains: searchDigits } },
                      { cnpj: { contains: searchDigits } },
                    ],
                  },
                },
              },
            ]
          : []),
        {
          realEstateProfile: {
            is: {
              name: { contains: query.search, mode: "insensitive" },
            },
          },
        },
      ];
    }

    const users = await prisma.user.findMany({
      where,
      orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        cpf: true,
        realEstateId: true,
        createdAt: true,
        updatedAt: true,
        realEstateProfile: {
          select: {
            id: true,
            profileType: true,
            name: true,
            cnpj: true,
            documentType: true,
            document: true,
            phone: true,
            responsibleName: true,
            signatureEmail: true,
            zipCode: true,
            street: true,
            number: true,
            complement: true,
            neighborhood: true,
            city: true,
            state: true,
          },
        },
        realEstate: {
          select: {
            id: true,
            name: true,
            email: true,
            realEstateProfile: {
              select: {
                name: true,
              },
            },
          },
        },
        sellerRealEstateLinks: {
          select: {
            realEstate: {
              select: {
                id: true,
                name: true,
                realEstateProfile: {
                  select: {
                    name: true,
                  },
                },
              },
            },
          },
        },
        wallet: {
          select: {
            availableCredits: true,
            isVip: true,
          },
        },
        _count: {
          select: {
            applications: true,
          },
        },
      },
    });

    return response.json({ users });
  }

  async updateStatus(request: Request, response: Response) {
    const params = userParamsSchema.parse(request.params);
    const body = updateUserStatusSchema.parse(request.body);

    if (params.id === request.user!.id && !body.isActive) {
      throw new AppError(
        400,
        "Você não pode inativar o seu próprio usuário.",
        "CANNOT_DEACTIVATE_SELF",
      );
    }

    const existing = await prisma.user.findUnique({
      where: { id: params.id },
      select: { id: true },
    });

    if (!existing) {
      throw new AppError(404, "Usuário não encontrado");
    }

    const user = await prisma.user.update({
      where: { id: params.id },
      data: { isActive: body.isActive },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
      },
    });

    return response.json({ user });
  }
}
