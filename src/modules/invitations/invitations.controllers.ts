import type { Request, Response } from "express";
import { findAllInvitations } from "./invitations.repositories.js";
import { acceptInvite, declineInvite } from "./invitations.services.js";

export async function list(_req: Request, res: Response) {
    const userId: number = res.locals.user.id;

    const invitations = await findAllInvitations(userId);

    res.status(200).json({ invitations });
}

export async function accept(_req: Request, res: Response) {
    const invitationId = res.locals.params.id;
    const userId: number = res.locals.user.id;

    const invitation = await acceptInvite({ userId, invitationId });

    res.status(200).json({ invitation });
}

export async function decline(_req: Request, res: Response) {
    const invitationId = res.locals.params.id;
    const userId: number = res.locals.user.id;

    await declineInvite({ userId, invitationId });

    res.status(204).end();
}