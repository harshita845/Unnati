import { AsyncLocalStorage } from "async_hooks";
import type { Request, Response, NextFunction } from "express";

/**
 * Some reads tidy up as they go (create missing defaults, expire an old record). If such a write
 * were announced, every open screen would reload, which reads again, which writes again: an endless
 * loop. So writes made while answering a GET are not announced.
 */
const context = new AsyncLocalStorage<{ readOnly: boolean }>();

export const trackReadRequests = (req: Request, _res: Response, next: NextFunction) =>
  context.run({ readOnly: req.method === "GET" || req.method === "HEAD" }, next);

export const isInsideRead = (): boolean => context.getStore()?.readOnly === true;
