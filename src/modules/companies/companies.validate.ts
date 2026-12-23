import { companyParamsSchema, companySchema, memberSchema, memberParamsSchema } from "./companies.schemas.js";
import { validateBody } from "#middlewares/validate-body.middleware";
import { validateParams } from "#middlewares/validate-params.middleware";

export const validateCompany = validateBody(companySchema);
export const validateCompanyParams = validateParams(companyParamsSchema);
export const validateMemberParams = validateParams(memberParamsSchema);
export const validateMember = validateBody(memberSchema);