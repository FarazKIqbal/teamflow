import { z } from "zod";
import { HttpError } from "./errors.js";

/** Reads `page` and `limit` from a query string; rejects anything that is not a positive integer within the cap. */
export function pageParams(query: unknown, defaultLimit = 20, maxLimit = 100) {
  const number = (fallback: number, max: number) =>
    z.preprocess(v => (v === undefined ? fallback : Number(v)), z.number().int().min(1).max(max));
  const parsed = z.object({ page: number(1, Infinity), limit: number(defaultLimit, maxLimit) }).safeParse(query);
  if (!parsed.success) throw new HttpError(400, `page and limit must be positive integers, limit at most ${maxLimit}`);
  return { ...parsed.data, skip: (parsed.data.page - 1) * parsed.data.limit };
}

export function paged(key: string, items: unknown[], total: number, { page, limit }: { page: number; limit: number }) {
  return { [key]: items, total, page, limit, totalPages: Math.ceil(total / limit) };
}
