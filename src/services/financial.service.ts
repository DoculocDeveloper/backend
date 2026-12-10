import { Prisma } from "@prisma/client";
import { UserRole } from "../domain/roles.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middlewares/error-handler.js";
import {
  GetFinancialSummaryQuery,
  RegisterPayoutBody,
} from "../schemas/financial.schemas.js";

function parseDateBoundary(dateStr?: string, isEnd = false): Date | undefined {
  if (!dateStr) return undefined;
  const trimmed = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date(
      `${trimmed}T${isEnd ? "23:59:59.999" : "00:00:00.000"}Z`,
    );
  }
  const parsed = new Date(trimmed);
  return isNaN(parsed.getTime()) ? undefined : parsed;
}

export class FinancialService {
  async getSummary(params: {
    query: GetFinancialSummaryQuery;
    userId: string;
    userRole: UserRole;
    userRealEstateId?: string | null;
  }) {
    const { query, userId, userRole, userRealEstateId } = params;
    const isAdmin =
      userRole === UserRole.ADMIN || userRole === UserRole.ACCOUNT_EXECUTIVE;

    let allowedRequesterIds: string[] | undefined;

    if (isAdmin) {
      if (query.requesterId) {
        allowedRequesterIds = [query.requesterId];
      }
    } else if (userRole === UserRole.SELLER) {
      const links = await prisma.realEstateSeller.findMany({
        where: { sellerId: userId },
        select: { realEstateId: true },
      });
      const ids = links.map((l) => l.realEstateId);
      if (userRealEstateId && !ids.includes(userRealEstateId)) {
        ids.push(userRealEstateId);
      }
      allowedRequesterIds = ids.length > 0 ? ids : ["none"];
    } else {
      allowedRequesterIds = [userId];
    }

    const gte = parseDateBoundary(query.startDate, false);
    const lte = parseDateBoundary(query.endDate, true);

    const dateFilter: Prisma.DateTimeFilter = {};
    if (gte) dateFilter.gte = gte;
    if (lte) dateFilter.lte = lte;

    const where: Prisma.RentalApplicationWhereInput = {
      status: "CONTRACT_GENERATED",
      contract: {
        is: {
          signatureStatus: "SIGNED",
          ...(Object.keys(dateFilter).length > 0
            ? {
                OR: [
                  { signedAt: dateFilter },
                  { signedAt: null, generatedAt: dateFilter },
                  { signedAt: null, generatedAt: null, createdAt: dateFilter },
                ],
              }
            : {}),
        },
      },
      ...(allowedRequesterIds
        ? { requesterId: { in: allowedRequesterIds } }
        : {}),
    };

    const applications = await prisma.rentalApplication.findMany({
      where,
      orderBy: [
        { contract: { signedAt: "desc" } },
        { createdAt: "desc" },
      ],
      select: {
        id: true,
        document: true,
        documentType: true,
        tenantName: true,
        rentValue: true,
        condominiumValue: true,
        feesValue: true,
        adhesionFee: true,
        requestedExpense: true,
        requesterId: true,
        createdAt: true,
        requester: {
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
        contract: {
          select: {
            id: true,
            fileName: true,
            generatedAt: true,
            signedAt: true,
            signatureStatus: true,
            doculocPayoutStatus: true,
            doculocPayoutAmount: true,
            doculocPayoutAt: true,
            partnerPayoutStatus: true,
            partnerPayoutAmount: true,
            partnerPayoutAt: true,
          },
        },
      },
    });

    let totalAdhesionFee = 0;
    let totalAdminFee = 0;
    let totalContractVolume = 0;
    let totalDoculocPaid = 0;
    let totalPartnerPaid = 0;

    const rankingMap = new Map<
      string,
      {
        id: string;
        name: string;
        contractsCount: number;
        totalVolume: number;
        totalAdhesionFee: number;
        totalAdminFee: number;
      }
    >();

    const items = applications
      .filter((app) => Boolean(app.contract))
      .map((app) => {
        const contract = app.contract!;
        const rentVal = Number(app.rentValue ?? 0);
        const condoVal = Number(app.condominiumValue ?? 0);
        const feesVal = Number(app.feesValue ?? 0);
        const packageSum = rentVal + condoVal + feesVal;
        const packageVal =
          packageSum > 0 ? packageSum : Number(app.requestedExpense ?? 0);

        const adhesionFee = Number(app.adhesionFee ?? 0);
        const adminFee = Number((packageVal * 0.1).toFixed(2));

        totalAdhesionFee += adhesionFee;
        totalAdminFee += adminFee;
        totalContractVolume += packageVal;

        if (contract.doculocPayoutStatus === "PAID") {
          totalDoculocPaid += Number(contract.doculocPayoutAmount ?? 0);
        }
        if (contract.partnerPayoutStatus === "PAID") {
          totalPartnerPaid += Number(contract.partnerPayoutAmount ?? 0);
        }

        const requesterName =
          app.requester?.realEstateProfile?.name ||
          app.requester?.name ||
          "Imobiliária";

        const existingRank = rankingMap.get(app.requesterId) ?? {
          id: app.requesterId,
          name: requesterName,
          contractsCount: 0,
          totalVolume: 0,
          totalAdhesionFee: 0,
          totalAdminFee: 0,
        };
        existingRank.contractsCount += 1;
        existingRank.totalVolume += packageVal;
        existingRank.totalAdhesionFee += adhesionFee;
        existingRank.totalAdminFee += adminFee;
        rankingMap.set(app.requesterId, existingRank);

        return {
          applicationId: app.id,
          contractId: contract.id,
          document: app.document,
          documentType: app.documentType,
          tenantName: app.tenantName || "Locatário",
          requesterId: app.requesterId,
          requesterName,
          rentValue: Number(rentVal.toFixed(2)),
          packageValue: Number(packageVal.toFixed(2)),
          adhesionFee: Number(adhesionFee.toFixed(2)),
          adminFee,
          signedAt: contract.signedAt ?? contract.generatedAt ?? app.createdAt,
          doculocPayout: {
            status: contract.doculocPayoutStatus,
            amount:
              contract.doculocPayoutAmount !== null
                ? Number(contract.doculocPayoutAmount)
                : null,
            paidAt: contract.doculocPayoutAt,
          },
          partnerPayout: {
            status: contract.partnerPayoutStatus,
            amount:
              contract.partnerPayoutAmount !== null
                ? Number(contract.partnerPayoutAmount)
                : null,
            paidAt: contract.partnerPayoutAt,
          },
        };
      });

    const contractsCount = items.length;
    const averageTicket =
      contractsCount > 0
        ? Number((totalContractVolume / contractsCount).toFixed(2))
        : 0;

    const topRealEstates = Array.from(rankingMap.values())
      .map((r) => ({
        ...r,
        totalVolume: Number(r.totalVolume.toFixed(2)),
        totalAdhesionFee: Number(r.totalAdhesionFee.toFixed(2)),
        totalAdminFee: Number(r.totalAdminFee.toFixed(2)),
      }))
      .sort((a, b) => {
        if (b.contractsCount !== a.contractsCount) {
          return b.contractsCount - a.contractsCount;
        }
        return b.totalVolume - a.totalVolume;
      });

    return {
      totals: {
        contractsCount,
        totalContractVolume: Number(totalContractVolume.toFixed(2)),
        averageTicket,
        totalAdhesionFee: Number(totalAdhesionFee.toFixed(2)),
        totalAdminFee: Number(totalAdminFee.toFixed(2)),
        totalDoculocPaid: Number(totalDoculocPaid.toFixed(2)),
        totalPartnerPaid: Number(totalPartnerPaid.toFixed(2)),
      },
      topRealEstates,
      items,
    };
  }

  async registerPayout(params: {
    contractId: string;
    adminId: string;
    body: RegisterPayoutBody;
  }) {
    const contract = await prisma.contract.findUnique({
      where: { id: params.contractId },
      select: {
        id: true,
        signatureStatus: true,
      },
    });

    if (!contract) {
      throw new AppError(404, "Contrato não encontrado");
    }

    if (contract.signatureStatus !== "SIGNED") {
      throw new AppError(
        400,
        "Apenas contratos assinados podem ter repasse registrado.",
        "CONTRACT_NOT_SIGNED",
      );
    }

    const now = new Date();
    const status = params.body.isExempt ? "EXEMPT" : "PAID";
    const amount = params.body.isExempt ? 0 : (params.body.amount ?? 0);

    const data =
      params.body.target === "DOCULOC"
        ? {
            doculocPayoutStatus: status as "PAID" | "EXEMPT",
            doculocPayoutAmount: amount,
            doculocPayoutAt: now,
            doculocPayoutById: params.adminId,
          }
        : {
            partnerPayoutStatus: status as "PAID" | "EXEMPT",
            partnerPayoutAmount: amount,
            partnerPayoutAt: now,
            partnerPayoutById: params.adminId,
          };

    const updated = await prisma.contract.update({
      where: { id: params.contractId },
      data,
      select: {
        id: true,
        doculocPayoutStatus: true,
        doculocPayoutAmount: true,
        doculocPayoutAt: true,
        partnerPayoutStatus: true,
        partnerPayoutAmount: true,
        partnerPayoutAt: true,
      },
    });

    return updated;
  }
}
