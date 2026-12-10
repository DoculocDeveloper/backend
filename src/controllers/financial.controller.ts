import { Request, Response } from "express";
import {
  getFinancialSummaryQuerySchema,
  registerPayoutBodySchema,
  registerPayoutParamsSchema,
} from "../schemas/financial.schemas.js";
import { FinancialService } from "../services/financial.service.js";

const financialService = new FinancialService();

export class FinancialController {
  async getSummary(request: Request, response: Response) {
    const query = getFinancialSummaryQuerySchema.parse(request.query);

    const result = await financialService.getSummary({
      query,
      userId: request.user!.id,
      userRole: request.user!.role,
      userRealEstateId: request.user!.realEstateId,
    });

    return response.json(result);
  }

  async registerPayout(request: Request, response: Response) {
    const params = registerPayoutParamsSchema.parse(request.params);
    const body = registerPayoutBodySchema.parse(request.body);

    const contract = await financialService.registerPayout({
      contractId: params.contractId,
      adminId: request.user!.id,
      body,
    });

    return response.json({ contract });
  }
}
