import { z } from "zod";
import { isActiveQuerySchema, objectIdSchema } from "./common.schemas.js";

export const userListQuerySchema = isActiveQuerySchema();
export const userIdParamSchema = z.object({ id: objectIdSchema }).strict();
