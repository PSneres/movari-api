import type { Response, Request } from "express";

export function statusOK(_req: Request, res: Response): void {
    res.status(200).json({ message: "Api is running "});
}