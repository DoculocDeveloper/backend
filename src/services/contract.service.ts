// Libs
import { prisma } from "../lib/prisma.js";
import Docxtemplater from "docxtemplater";
import path from "node:path";
import PizZip from "pizzip";
import fs from "node:fs";

// Errors
import { AppError } from "../middlewares/error-handler.js";

// Types
import { env } from "../config/env.js";
import { UserRole } from "../domain/roles.js";
import type { Prisma } from "@prisma/client";

// Services
import { StorageService } from "./storage.service.js";

const storageService = new StorageService();

function toNumber(value: unknown) {
  if (value === null || value === undefined) {
    return 0;
  }

  return Number(value);
}

function formatCurrency(value: unknown) {
  const numberValue = toNumber(value);

  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(numberValue);
}

function onlyDigits(value?: string | null) {
  return String(value ?? "").replace(/\D/g, "");
}

function formatCpf(value?: string | null) {
  const digits = onlyDigits(value);

  if (digits.length !== 11) return value ?? "";

  return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
}

function formatCnpj(value?: string | null) {
  const digits = onlyDigits(value);

  if (digits.length !== 14) return value ?? "";

  return digits.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    "$1.$2.$3/$4-$5",
  );
}

function formatZipCode(value?: string | null) {
  const digits = onlyDigits(value);
  if (digits.length !== 8) return value ?? "";
  return digits.replace(/^(\d{5})(\d{3})$/, "$1-$2");
}

function formatComplement(value?: string | null) {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("-") || trimmed.startsWith(",")) {
    return ` ${trimmed}`;
  }
  return ` - ${trimmed}`;
}

function formatPhone(phone?: string | null) {
  const digits = onlyDigits(phone);
  if (digits.length === 11) {
    return digits.replace(/^(\d{2})(\d{5})(\d{4})$/, "($1) $2-$3");
  }
  if (digits.length === 10) {
    return digits.replace(/^(\d{2})(\d{4})(\d{4})$/, "($1) $2-$3");
  }
  return phone ?? "";
}

function formatPartnerDocument(params: {
  document?: string | null;
  documentType?: string | null;
}) {
  if (params.documentType === "CPF") {
    return formatCpf(params.document);
  }

  if (params.documentType === "CNPJ") {
    return formatCnpj(params.document);
  }

  const digits = onlyDigits(params.document);

  if (digits.length === 11) return formatCpf(digits);
  if (digits.length === 14) return formatCnpj(digits);

  return params.document ?? "";
}

function buildPartnerContractData(params: {
  requester: {
    name: string;
    email: string;
    realEstateProfile?: {
      profileType?: string | null;
      name?: string | null;
      cnpj?: string | null;
      documentType?: string | null;
      document?: string | null;
      phone?: string | null;
      responsibleName?: string | null;
      signatureEmail?: string | null;
      zipCode?: string | null;
      street?: string | null;
      number?: string | null;
      complement?: string | null;
      neighborhood?: string | null;
      city?: string | null;
      state?: string | null;
    } | null;
  };
}) {
  const profile = params.requester.realEstateProfile;

  const isAutonomousBroker = profile?.profileType === "AUTONOMOUS_BROKER";

  const documentType = isAutonomousBroker ? "CPF" : "CNPJ";

  const rawDocument = profile?.document ?? profile?.cnpj ?? "";

  const formattedDocument = formatPartnerDocument({
    document: rawDocument,
    documentType: profile?.documentType ?? documentType,
  });

  const partnerName = profile?.name ?? params.requester.name;

  const responsibleName = profile?.responsibleName ?? params.requester.name;

  const addressLine = [
    profile?.street,
    profile?.number ? `nº ${profile.number}` : null,
    profile?.complement,
  ]
    .filter(Boolean)
    .join(", ");

  const cityLine = [
    profile?.neighborhood ? `bairro ${profile.neighborhood}` : null,
    profile?.city,
    profile?.state,
  ]
    .filter(Boolean)
    .join(", ");

  return {
    isAutonomousBroker,

    partnerType: isAutonomousBroker ? "AUTONOMOUS_BROKER" : "COMPANY",

    partnerTypeLabel: isAutonomousBroker ? "Corretor autônomo" : "Imobiliária",

    partnerSectionTitle: isAutonomousBroker
      ? "DADOS DO CORRETOR AUTÔNOMO"
      : "DADOS DA IMOBILIÁRIA",

    partnerSignatureLabel: isAutonomousBroker
      ? "CORRETOR(A) AUTÔNOMO(A)"
      : "ADMINISTRADOR(A) / IMOBILIÁRIA",

    partnerName,
    partnerEmail:
      profile?.signatureEmail?.trim() || params.requester.email,
    partnerPhone: profile?.phone ?? "",
    partnerResponsibleName: responsibleName,

    partnerDocumentLabel: documentType,
    partnerDocument: formattedDocument,

    partnerZipCode: formatZipCode(profile?.zipCode),
    partnerStreet: profile?.street ?? "",
    partnerNumber: profile?.number ?? "",
    partnerComplement: formatComplement(profile?.complement),
    partnerNeighborhood: profile?.neighborhood ?? "",
    partnerCity: profile?.city ?? "",
    partnerState: profile?.state ?? "",

    partnerAddressLine: addressLine,
    partnerCityLine: cityLine,
  };
}

function assertContractDataIsComplete(application: any) {
  const requiredFields = [
    "propertyZipCode",
    "propertyStreet",
    "propertyNumber",
    "propertyNeighborhood",
    "propertyCity",
    "propertyState",
  ];

  const missingFields = requiredFields.filter((field) => !application[field]);

  if (missingFields.length > 0) {
    throw new AppError(
      400,
      `Dados obrigatórios ausentes para gerar contrato: ${missingFields.join(", ")}`,
    );
  }

  if (!application.tenants || application.tenants.length === 0) {
    throw new AppError(
      400,
      "Informe pelo menos um locatário para gerar o contrato.",
    );
  }
}

/**
 * Configuração de templates personalizados por parceiro/imobiliária.
 *
 * MECANISMO DE ROLLBACK RÁPIDO:
 * Para desativar imediatamente qualquer template customizado e voltar ao modelo
 * padrão para 100% das imobiliárias, basta alterar ENABLE_CUSTOM_TEMPLATES para false.
 */
const ENABLE_CUSTOM_TEMPLATES = true;

const COLINA_CUSTOM_TEMPLATE_PATH = path.resolve(
  process.cwd(),
  "src/templates/colina-rental-application-contract.docx",
);

const COLINA_NEW_TEMPLATE_PATH = path.resolve(
  process.cwd(),
  "src/templates/Termos garantia Doculoc 23.10.26 - Colina.docx",
);

const AMICI_CUSTOM_TEMPLATE_PATH = path.resolve(
  process.cwd(),
  "src/templates/amici-rental-application-contract.docx",
);

function resolveContractTemplatePath(requester?: {
  email?: string | null;
  realEstateProfile?: { cnpj?: string | null } | null;
}): string {
  if (!ENABLE_CUSTOM_TEMPLATES) {
    return env.CONTRACT_TEMPLATE_PATH;
  }

  const requesterEmail = (requester?.email ?? "").toLowerCase().trim();
  const requesterCnpj = (requester?.realEstateProfile?.cnpj ?? "").replace(/\D/g, "");

  const isColina =
    requesterEmail === "atendimento@imobiliariacolina.com.br" ||
    requesterEmail === "administracao@imobiliariacolina.com.br" ||
    requesterCnpj === "30793440000104";

  if (isColina) {
    if (fs.existsSync(COLINA_NEW_TEMPLATE_PATH)) {
      return COLINA_NEW_TEMPLATE_PATH;
    }
    if (fs.existsSync(COLINA_CUSTOM_TEMPLATE_PATH)) {
      return COLINA_CUSTOM_TEMPLATE_PATH;
    }
  }

  const isAmici =
    requesterEmail === "lucas@amicigestao.com.br" ||
    requesterCnpj === "53944193000103";

  if (isAmici && fs.existsSync(AMICI_CUSTOM_TEMPLATE_PATH)) {
    return AMICI_CUSTOM_TEMPLATE_PATH;
  }

  return env.CONTRACT_TEMPLATE_PATH;
}

async function renderAndUploadContractDocument(params: {
  application: any;
  templatePath: string;
}) {
  const { application, templatePath } = params;

  if (!fs.existsSync(templatePath)) {
    throw new AppError(500, "Template de contrato não encontrado");
  }

  if (env.STORAGE_DRIVER === "local") {
    fs.mkdirSync(env.CONTRACT_OUTPUT_DIR, {
      recursive: true,
    });
  }

  const templateBinary = fs.readFileSync(templatePath, "binary");
  const zip = new PizZip(templateBinary);

  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
  });

  const rentValueNumber = toNumber(application.rentValue);
  const condominiumValueNumber = toNumber(application.condominiumValue);
  const feesValueNumber = toNumber(application.feesValue);
  const packageSum =
    rentValueNumber + condominiumValueNumber + feesValueNumber;
  const packageValue =
    packageSum > 0 ? packageSum : toNumber(application.requestedExpense);
  const monthlyServiceFee = packageValue * 0.1;

  const partner = buildPartnerContractData({
    requester: application.requester,
  });

  const tenants =
    application.tenants && application.tenants.length > 0
      ? application.tenants.map((tenant: any) => {
          const formattedDoc = formatPartnerDocument({ document: tenant.document });
          const formattedPhone = formatPhone(tenant.phone);
          return {
            order: tenant.order,
            name: tenant.name,
            document: formattedDoc,
            email: tenant.email,
            phone: formattedPhone,
            tenantLine: `${tenant.order}. Nome: ${tenant.name} | Documento: ${formattedDoc} | E-mail: ${tenant.email} | Tel.: ${formattedPhone}`,
          };
        })
      : [
          {
            order: 1,
            name: application.tenantName ?? "",
            document: formatPartnerDocument({ document: application.tenantDocument }),
            email: application.tenantEmail ?? "",
            phone: formatPhone(application.tenantPhone),
            tenantLine: `1. Nome: ${application.tenantName ?? ""} | Documento: ${formatPartnerDocument({ document: application.tenantDocument })} | E-mail: ${application.tenantEmail ?? ""} | Tel.: ${formatPhone(application.tenantPhone)}`,
          },
        ];

  const mainTenant = tenants[0];
  const allTenantsLines = tenants.map((t: any) => t.tenantLine).join("\n\n");

  doc.render({
    tenantName: mainTenant.name,
    tenantDocument: mainTenant.document,
    tenantEmail: mainTenant.email,
    tenantPhone: mainTenant.phone,

    tenants,
    tenantCount: tenants.length,

    propertyZipCode: formatZipCode(application.propertyZipCode),
    propertyStreet: application.propertyStreet,
    propertyNumber: application.propertyNumber,
    propertyComplement: formatComplement(application.propertyComplement),
    propertyNeighborhood: application.propertyNeighborhood,
    propertyCity: application.propertyCity,
    propertyState: application.propertyState,

    rentValue: formatCurrency(application.rentValue),
    condominiumValue: formatCurrency(application.condominiumValue),
    feesValue: formatCurrency(application.feesValue ?? 0),
    iptuValue: formatCurrency(application.feesValue ?? 0),
    adhesionFee: formatCurrency(application.adhesionFee ?? 0),
    requestedExpense: formatCurrency(packageValue),

    monthlyServiceFee: formatCurrency(monthlyServiceFee),

    partnerType: partner.partnerType,
    partnerTypeLabel: partner.partnerTypeLabel,
    partnerSectionTitle: partner.partnerSectionTitle,
    partnerSignatureLabel: partner.partnerSignatureLabel,

    partnerName: partner.partnerName,
    partnerEmail: partner.partnerEmail,
    partnerPhone: partner.partnerPhone,
    partnerResponsibleName: partner.partnerResponsibleName,
    partnerDocumentLabel: partner.partnerDocumentLabel,
    partnerDocument: partner.partnerDocument,

    partnerZipCode: partner.partnerZipCode,
    partnerStreet: partner.partnerStreet,
    partnerNumber: partner.partnerNumber,
    partnerComplement: partner.partnerComplement,
    partnerNeighborhood: partner.partnerNeighborhood,
    partnerCity: partner.partnerCity,
    partnerState: partner.partnerState,

    partnerAddressLine: partner.partnerAddressLine,
    partnerCityLine: partner.partnerCityLine,

    // Compatibilidade com o template antigo
    realEstateName: partner.partnerName,
    realEstateEmail: partner.partnerEmail,
    realEstateCnpj: partner.partnerDocument,
    realEstatePhone: partner.partnerPhone,
    realEstateResponsibleName: partner.partnerResponsibleName,
    realEstateZipCode: partner.partnerZipCode,
    realEstateStreet: partner.partnerStreet,
    realEstateNumber: partner.partnerNumber,
    realEstateComplement: partner.partnerComplement,
    realEstateNeighborhood: partner.partnerNeighborhood,
    realEstateCity: partner.partnerCity,
    realEstateState: partner.partnerState,

    realEstateAddressLine: partner.partnerAddressLine,
    realEstateCityLine: partner.partnerCityLine,

    tenantLine: allTenantsLines,
    partnerLine: [
      partner.partnerName,
      partner.partnerDocument
        ? `${partner.partnerDocumentLabel}: ${partner.partnerDocument}`
        : null,
      partner.partnerEmail ? `E-mail: ${partner.partnerEmail}` : null,
      partner.partnerPhone ? `Tel.: ${partner.partnerPhone}` : null,
    ]
      .filter(Boolean)
      .join(" | "),
    propertyLine: [
      application.propertyStreet
        ? `${application.propertyStreet}${application.propertyNumber ? `, nº ${application.propertyNumber}` : ""}`
        : null,
      application.propertyComplement
        ? application.propertyComplement.trim()
        : null,
      application.propertyNeighborhood
        ? `Bairro: ${application.propertyNeighborhood}`
        : null,
      application.propertyCity && application.propertyState
        ? `${application.propertyCity}/${application.propertyState}`
        : null,
      application.propertyZipCode
        ? `CEP: ${formatZipCode(application.propertyZipCode)}`
        : null,
    ]
      .filter(Boolean)
      .join(" - "),

    generatedAt: new Intl.DateTimeFormat("pt-BR").format(new Date()),
  });

  const buffer = doc.getZip().generate({
    type: "nodebuffer",
    compression: "DEFLATE",
  });

  const fileName = `contrato-${application.id}.docx`;
  const storageKey = `contracts/${new Date().getFullYear()}/${application.id}/${fileName}`;

  const uploadedFile = await storageService.upload({
    buffer,
    key: storageKey,
    fileName,
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });

  return {
    uploadedFile,
    templateName: path.basename(templatePath),
  };
}

export class ContractService {
  async generateContract(params: { applicationId: string; adminId: string }) {
    const application = await prisma.rentalApplication.findUnique({
      where: {
        id: params.applicationId,
      },
      include: {
        contract: true,
        tenants: {
          orderBy: {
            order: "asc",
          },
        },
        requester: {
          include: {
            realEstateProfile: true,
          },
        },
      },
    });

    if (!application) {
      throw new AppError(404, "Consulta não encontrada");
    }

    const canGenerate =
      application.status === "WAITING_ADMIN_CONTRACT" ||
      (application.status === "WAITING_REAL_ESTATE_RETURN" &&
        application.previousStatus === "WAITING_ADMIN_CONTRACT");

    if (!canGenerate) {
      throw new AppError(
        400,
        "Essa consulta ainda não está pronta para geração de contrato.",
      );
    }

    assertContractDataIsComplete(application);

    const templatePath = resolveContractTemplatePath(application.requester);

    let renderResult: { uploadedFile: any; templateName: string };

    try {
      renderResult = await renderAndUploadContractDocument({
        application,
        templatePath,
      });
    } catch (error) {
      await prisma.contract.upsert({
        where: {
          applicationId: application.id,
        },
        create: {
          applicationId: application.id,
          status: "FAILED",
          templateName: path.basename(templatePath),
          errorMessage:
            error instanceof Error
              ? error.message
              : "Erro ao renderizar contrato",
        },
        update: {
          status: "FAILED",
          templateName: path.basename(templatePath),
          errorMessage:
            error instanceof Error
              ? error.message
              : "Erro ao renderizar contrato",
        },
      });

      throw new AppError(500, "Erro ao preencher o template do contrato");
    }

    const { uploadedFile, templateName } = renderResult;

    const contract = await prisma.$transaction(async (tx) => {
      const updatedContract = await tx.contract.upsert({
        where: {
          applicationId: application.id,
        },
        create: {
          applicationId: application.id,
          status: "GENERATED",
          templateName,

          filePath: uploadedFile.filePath,
          fileName: uploadedFile.fileName,
          mimeType: uploadedFile.mimeType,
          sizeBytes: uploadedFile.sizeBytes,
          storageDriver: uploadedFile.storageDriver,
          storageBucket: uploadedFile.storageBucket,
          storageKey: uploadedFile.storageKey,

          generatedById: params.adminId,
          generatedAt: new Date(),
        },
        update: {
          status: "GENERATED",
          templateName,

          filePath: uploadedFile.filePath,
          fileName: uploadedFile.fileName,
          mimeType: uploadedFile.mimeType,
          sizeBytes: uploadedFile.sizeBytes,
          storageDriver: uploadedFile.storageDriver,
          storageBucket: uploadedFile.storageBucket,
          storageKey: uploadedFile.storageKey,

          generatedById: params.adminId,
          generatedAt: new Date(),
          errorMessage: null,

          clicksignEnvelopeId: null,
          clicksignDocumentId: null,
          signatureStatus: "NOT_SENT",
          signatureError: null,
          sentToSignatureAt: null,
          signedAt: null,
        },
      });

      await tx.contractSigner.deleteMany({
        where: {
          contractId: updatedContract.id,
        },
      });

      await tx.rentalApplication.update({
        where: {
          id: application.id,
        },
        data: {
          status: "CONTRACT_GENERATED",
          previousStatus: null,
        },
      });

      return updatedContract;
    });

    return contract;
  }

  async syncContractDocumentOnDownload(contractId: string) {
    const contract = await prisma.contract.findUnique({
      where: {
        id: contractId,
      },
      include: {
        application: {
          include: {
            tenants: {
              orderBy: {
                order: "asc",
              },
            },
            requester: {
              include: {
                realEstateProfile: true,
              },
            },
          },
        },
      },
    });

    if (!contract || !contract.application) {
      return null;
    }

    // Se já foi assinado pelas partes, não altera o documento físico assinado
    if (contract.signatureStatus === "SIGNED" || contract.signedAt) {
      return contract;
    }

    try {
      const templatePath = resolveContractTemplatePath(contract.application.requester);
      if (!fs.existsSync(templatePath)) {
        return contract;
      }

      const { uploadedFile, templateName } = await renderAndUploadContractDocument({
        application: contract.application,
        templatePath,
      });

      const updatedContract = await prisma.contract.update({
        where: { id: contract.id },
        data: {
          templateName,
          filePath: uploadedFile.filePath,
          fileName: uploadedFile.fileName,
          mimeType: uploadedFile.mimeType,
          sizeBytes: uploadedFile.sizeBytes,
          storageDriver: uploadedFile.storageDriver,
          storageBucket: uploadedFile.storageBucket,
          storageKey: uploadedFile.storageKey,
        },
        include: {
          application: true,
        },
      });

      return updatedContract;
    } catch (error) {
      console.error("[SYNC_CONTRACT_ON_DOWNLOAD_ERROR]", error);
      return contract;
    }
  }

  private async resolveAllowedRequesterIds(params: {
    requesterId?: string;
    userId: string;
    userRole: UserRole;
    userRealEstateId?: string | null;
  }): Promise<string[] | undefined> {
    const isAdmin =
      params.userRole === UserRole.ADMIN ||
      params.userRole === UserRole.ACCOUNT_EXECUTIVE;

    if (isAdmin) {
      return params.requesterId ? [params.requesterId] : undefined;
    }

    if (params.userRole === UserRole.SELLER) {
      const links = await prisma.realEstateSeller.findMany({
        where: { sellerId: params.userId },
        select: { realEstateId: true },
      });
      const ids = links.map((l) => l.realEstateId);
      if (params.userRealEstateId && !ids.includes(params.userRealEstateId)) {
        ids.push(params.userRealEstateId);
      }
      return ids.length > 0 ? ids : ["none"];
    }

    return [params.userId];
  }

  private getMonthBoundaries(month?: string) {
    const now = new Date();
    const targetMonth =
      month ??
      `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const [yearStr, monthStr] = targetMonth.split("-");
    const year = Number(yearStr);
    const monthIdx = Number(monthStr) - 1;
    const monthStart = new Date(Date.UTC(year, monthIdx, 1, 0, 0, 0, 0));
    const monthEnd = new Date(Date.UTC(year, monthIdx + 1, 0, 23, 59, 59, 999));
    return { targetMonth, monthStart, monthEnd };
  }

  private classifyApplicationForSummary(
    app: {
      status: string;
      previousStatus: string | null;
      adminDecision: string | null;
      createdAt: Date;
      contract: {
        signatureStatus: string;
        signedAt: Date | null;
        generatedAt: Date | null;
      } | null;
    },
    monthStart: Date,
    monthEnd: Date,
  ) {
    const isActiveSigned =
      (app.status === "CONTRACT_GENERATED" ||
        (app.status === "WAITING_REAL_ESTATE_RETURN" &&
          app.previousStatus === "CONTRACT_GENERATED")) &&
      app.contract?.signatureStatus === "SIGNED";

    const isRejected =
      app.status === "REJECTED" ||
      app.status === "ADMIN_REJECTED" ||
      app.adminDecision === "REJECTED";

    const isApprovedNotSigned =
      !isActiveSigned &&
      !isRejected &&
      app.status !== "CANCELLED" &&
      app.status !== "CONTRACT_DECLINED" &&
      app.status !== "CONSULTED" &&
      app.status !== "CONTESTED" &&
      app.contract?.signatureStatus !== "REFUSED" &&
      app.contract?.signatureStatus !== "CANCELLED";

    const refDate =
      app.contract?.signedAt ?? app.contract?.generatedAt ?? app.createdAt;
    const isActiveInMonth =
      isActiveSigned && refDate >= monthStart && refDate <= monthEnd;

    return {
      isActiveSigned,
      isActiveInMonth,
      isApprovedNotSigned,
      isRejected,
      refDate,
    };
  }

  async getSummary(params: {
    month?: string;
    requesterId?: string;
    userId: string;
    userRole: UserRole;
    userRealEstateId?: string | null;
  }) {
    const allowedRequesterIds = await this.resolveAllowedRequesterIds(params);
    const { targetMonth, monthStart, monthEnd } = this.getMonthBoundaries(
      params.month,
    );

    const where: Prisma.RentalApplicationWhereInput = {
      ...(allowedRequesterIds
        ? { requesterId: { in: allowedRequesterIds } }
        : {}),
    };

    const applications = await prisma.rentalApplication.findMany({
      where,
      select: {
        id: true,
        status: true,
        previousStatus: true,
        adminDecision: true,
        requesterId: true,
        createdAt: true,
        requester: {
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
        contract: {
          select: {
            signatureStatus: true,
            signedAt: true,
            generatedAt: true,
          },
        },
      },
    });

    let activeMonth = 0;
    let activeConsolidated = 0;
    let approvedNotSigned = 0;
    let rejected = 0;

    const clientMap = new Map<
      string,
      {
        id: string;
        name: string;
        activeMonth: number;
        activeConsolidated: number;
        approvedNotSigned: number;
        rejected: number;
      }
    >();

    for (const app of applications) {
      const clientName =
        app.requester?.realEstateProfile?.name ||
        app.requester?.name ||
        "Imobiliária";

      const clientEntry = clientMap.get(app.requesterId) ?? {
        id: app.requesterId,
        name: clientName,
        activeMonth: 0,
        activeConsolidated: 0,
        approvedNotSigned: 0,
        rejected: 0,
      };

      const {
        isActiveSigned,
        isActiveInMonth,
        isApprovedNotSigned,
        isRejected,
      } = this.classifyApplicationForSummary(app, monthStart, monthEnd);

      if (isActiveSigned) {
        activeConsolidated += 1;
        clientEntry.activeConsolidated += 1;

        if (isActiveInMonth) {
          activeMonth += 1;
          clientEntry.activeMonth += 1;
        }
      } else if (isApprovedNotSigned) {
        approvedNotSigned += 1;
        clientEntry.approvedNotSigned += 1;
      } else if (isRejected) {
        rejected += 1;
        clientEntry.rejected += 1;
      }

      clientMap.set(app.requesterId, clientEntry);
    }

    const byClient = Array.from(clientMap.values()).sort((a, b) => {
      if (b.activeConsolidated !== a.activeConsolidated) {
        return b.activeConsolidated - a.activeConsolidated;
      }
      if (b.approvedNotSigned !== a.approvedNotSigned) {
        return b.approvedNotSigned - a.approvedNotSigned;
      }
      return a.name.localeCompare(b.name, "pt-BR");
    });

    // Série mensal (últimos 12 meses até targetMonth) para gráfico de barras empilhadas
    const [tYear, tMonth] = targetMonth.split("-").map(Number);
    const monthNames = [
      "jan",
      "fev",
      "mar",
      "abr",
      "mai",
      "jun",
      "jul",
      "ago",
      "set",
      "out",
      "nov",
      "dez",
    ];
    const monthlySeriesMap = new Map<
      string,
      {
        month: string;
        label: string;
        generated: number;
        active: number;
        notSigned: number;
        declined: number;
      }
    >();

    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(tYear, tMonth - 1 - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      const label = `${monthNames[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(-2)}`;
      monthlySeriesMap.set(key, {
        month: key,
        label,
        generated: 0,
        active: 0,
        notSigned: 0,
        declined: 0,
      });
    }

    for (const app of applications) {
      const hasGeneratedContract =
        Boolean(app.contract) ||
        app.status === "CONTRACT_GENERATED" ||
        app.status === "CONTRACT_DECLINED" ||
        (app.status === "WAITING_REAL_ESTATE_RETURN" &&
          app.previousStatus === "CONTRACT_GENERATED");

      if (!hasGeneratedContract) continue;

      const genDate = app.contract?.generatedAt ?? app.createdAt;
      const genKey = `${genDate.getUTCFullYear()}-${String(genDate.getUTCMonth() + 1).padStart(2, "0")}`;
      const bucket = monthlySeriesMap.get(genKey);
      if (!bucket) continue;

      const isActive =
        (app.status === "CONTRACT_GENERATED" ||
          (app.status === "WAITING_REAL_ESTATE_RETURN" &&
            app.previousStatus === "CONTRACT_GENERATED")) &&
        app.contract?.signatureStatus === "SIGNED";

      const isDeclined =
        app.status === "CONTRACT_DECLINED" ||
        app.contract?.signatureStatus === "REFUSED" ||
        app.contract?.signatureStatus === "CANCELLED";

      bucket.generated += 1;
      if (isActive) {
        bucket.active += 1;
      } else if (isDeclined) {
        bucket.declined += 1;
      } else {
        bucket.notSigned += 1;
      }
    }

    const monthlySeries = Array.from(monthlySeriesMap.values());

    return {
      month: targetMonth,
      totals: {
        activeMonth,
        activeConsolidated,
        approvedNotSigned,
        rejected,
      },
      byClient,
      monthlySeries,
    };
  }

  async getSummaryDetails(params: {
    category:
      | "ACTIVE_MONTH"
      | "ACTIVE_CONSOLIDATED"
      | "APPROVED_NOT_SIGNED"
      | "REJECTED";
    month?: string;
    requesterId?: string;
    userId: string;
    userRole: UserRole;
    userRealEstateId?: string | null;
  }) {
    const allowedRequesterIds = await this.resolveAllowedRequesterIds(params);
    const { monthStart, monthEnd } = this.getMonthBoundaries(params.month);

    const where: Prisma.RentalApplicationWhereInput = {
      ...(allowedRequesterIds
        ? { requesterId: { in: allowedRequesterIds } }
        : {}),
    };

    const applications = await prisma.rentalApplication.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        document: true,
        documentType: true,
        tenantName: true,
        status: true,
        previousStatus: true,
        adminDecision: true,
        requesterId: true,
        rentValue: true,
        condominiumValue: true,
        feesValue: true,
        requestedExpense: true,
        createdAt: true,
        requester: {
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
        contract: {
          select: {
            id: true,
            signatureStatus: true,
            signedAt: true,
            generatedAt: true,
          },
        },
      },
    });

    const items = applications
      .map((app) => {
        const classification = this.classifyApplicationForSummary(
          app,
          monthStart,
          monthEnd,
        );
        const matches =
          (params.category === "ACTIVE_MONTH" &&
            classification.isActiveInMonth) ||
          (params.category === "ACTIVE_CONSOLIDATED" &&
            classification.isActiveSigned) ||
          (params.category === "APPROVED_NOT_SIGNED" &&
            classification.isApprovedNotSigned) ||
          (params.category === "REJECTED" && classification.isRejected);

        if (!matches) return null;

        const packageSum =
          toNumber(app.rentValue) +
          toNumber(app.condominiumValue) +
          toNumber(app.feesValue);
        const packageValue =
          packageSum > 0 ? packageSum : toNumber(app.requestedExpense);

        return {
          applicationId: app.id,
          contractId: app.contract?.id ?? null,
          tenantName: app.tenantName || "Locatário",
          document: app.document,
          documentType: app.documentType,
          requesterId: app.requesterId,
          requesterName:
            app.requester?.realEstateProfile?.name ||
            app.requester?.name ||
            "Imobiliária",
          status: app.status,
          signatureStatus: app.contract?.signatureStatus ?? null,
          packageValue: Number(packageValue.toFixed(2)),
          referenceDate: classification.refDate.toISOString(),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort(
        (a, b) =>
          new Date(b.referenceDate).getTime() -
          new Date(a.referenceDate).getTime(),
      );

    return { items };
  }
}
