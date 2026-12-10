import { z } from "zod";

export const getFinancialSummaryQuerySchema = z.object({
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  requesterId: z.string().uuid().optional(),
});

export type GetFinancialSummaryQuery = z.infer<
  typeof getFinancialSummaryQuerySchema
>;

export const registerPayoutParamsSchema = z.object({
  contractId: z.string().uuid("ID de contrato inválido"),
});

export const registerPayoutBodySchema = z
  .object({
    target: z.enum(["DOCULOC", "PARTNER"]),
    isExempt: z.boolean().default(false),
    amount: z.coerce.number().min(0, "O valor não pode ser negativo").optional(),
  })
  .refine(
    (data) => {
      if (data.isExempt) return true;
      return typeof data.amount === "number" && data.amount >= 0;
    },
    {
      message: "Informe o valor do repasse ou marque como isento.",
      path: ["amount"],
    },
  );

export type RegisterPayoutBody = z.infer<typeof registerPayoutBodySchema>;
