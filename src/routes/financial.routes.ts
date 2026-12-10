import { Router } from "express";
import { FinancialController } from "../controllers/financial.controller.js";
import { UserRole } from "../domain/roles.js";
import { asyncHandler } from "../middlewares/async-handler.js";
import { authorize, ensureAuthenticated } from "../middlewares/auth.js";

const financialRoutes = Router();
const financialController = new FinancialController();

financialRoutes.use(ensureAuthenticated);

financialRoutes.get(
  "/summary",
  authorize(
    UserRole.ADMIN,
    UserRole.ACCOUNT_EXECUTIVE,
    UserRole.REAL_ESTATE,
    UserRole.SELLER,
  ),
  asyncHandler(financialController.getSummary),
);

financialRoutes.patch(
  "/contracts/:contractId/payout",
  authorize(UserRole.ADMIN),
  asyncHandler(financialController.registerPayout),
);

export { financialRoutes };
