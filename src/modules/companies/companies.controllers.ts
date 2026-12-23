import type { Request, Response } from "express";
import type { CompanyInput, CompanyParams, MemberInput, MemberParams } from "./companies.schemas.js";
import type { CompanyMember } from "#types/CompanyMember";
import { createCompany, deleteCompany, updateCompany, inviteMember, fetchCompany, fetchCompanyMembers, leaveCompany, kickMember } from "./companies.services.js";
import { findAllCompanies } from "./companies.repositories.js";

export async function create(_req: Request, res: Response)  {
    const { name }: CompanyInput = res.locals.body;
    const ownerId = res.locals.user.id;

    const company = await createCompany({ ownerId, name, });

    res.status(201).json({ company });
}

export async function remove(_req: Request, res: Response) {
    const { id }: CompanyParams = res.locals.params;
    const { name }: CompanyInput = res.locals.body;
    const ownerId: number = res.locals.user.id;

    await deleteCompany({ ownerId, id, name });

    res.status(204).end();
}

export async function update(_req: Request, res: Response) {
    const { id }: CompanyParams = res.locals.params;
    const { name }: CompanyInput = res.locals.body;
    const ownerId: number = res.locals.user.id;

    const company = await updateCompany({ ownerId, id, name });

    res.status(200).json({ company });
}

export async function invite(_req: Request, res: Response) {
    const { id: companyId }: CompanyParams = res.locals.params;
    const { userId }: MemberInput = res.locals.body;
    const ownerId: number = res.locals.user.id;

    const companyMember: CompanyMember = await inviteMember({ ownerId, companyId, userId });

    res.status(201).json({ member: companyMember });
}

export async function listCompanies(_req: Request, res: Response) {
    const userId: number = res.locals.user.id;

    const companies = await findAllCompanies(userId);

    res.status(200).json({ companies });
}

export async function getCompany(_req: Request, res: Response) {
    const { id: companyId }: CompanyParams = res.locals.params;
    const userId: number = res.locals.user.id;

    const company = await fetchCompany({ companyId, userId });

    res.status(200).json({ company });
}

export async function listMembers(_req: Request, res: Response)  {
    const { id: companyId }: CompanyParams = res.locals.params;
    const userId: number = res.locals.user.id;

    const members = await fetchCompanyMembers({ companyId, userId });

    res.status(200).json({ members });
}

export async function leave(_req: Request, res: Response) {
    const { id: companyId }: CompanyParams = res.locals.params;
    const userId: number = res.locals.user.id;

    await leaveCompany({ companyId, userId });

    res.status(204).end();
}

export async function kick(_req: Request, res: Response) {
    const { id: companyId, userId }: MemberParams = res.locals.params;
    const ownerId: number = res.locals.user.id;

    await kickMember({ ownerId, companyId, userId });

    res.status(204).end();
}