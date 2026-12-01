import { Router } from "express";
import { UserController } from "../controllers/user.controller.js";
import { UserRole } from "../domain/roles.js";
import { asyncHandler } from "../middlewares/async-handler.js";
import { authorize, ensureAuthenticated } from "../middlewares/auth.js";

const userRoutes = Router();
const userController = new UserController();

userRoutes.use(ensureAuthenticated);
userRoutes.use(authorize(UserRole.ADMIN));

userRoutes.get("/", asyncHandler(userController.list));
userRoutes.patch("/:id/status", asyncHandler(userController.updateStatus));

export { userRoutes };
