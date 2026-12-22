import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const changes = z.array(text(300)).max(30);
export const changelogInput = z.object({
    notifyDiscord: z.boolean().optional(),
    version: text(64).regex(
        /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    ),
    title: text(120),
    publishedAt: z.iso.datetime().transform((value) => new Date(value)),
    changes: z.object({ added: changes, fixed: changes, improved: changes }),
});
export const faqInput = z.object({
    question: text(200),
    answer: text(1500),
    sortOrder: z.number().int().min(0).max(9999),
});
export const siteKey = z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/);
const hostname = z
    .string()
    .max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
export const siteInput = z.object({
    displayName: text(40),
    domains: z
        .array(hostname)
        .min(1)
        .max(20)
        .transform((values) => [...new Set(values)]),
});
export const announcementInput = z.object({
    message: text(200),
    level: z.enum(["info", "warning", "success"]),
    active: z.boolean(),
    href: z
        .string()
        .refine((value) => {
            if (/[\s\\]/u.test(value)) return false;
            if (value.startsWith("/")) return !value.startsWith("//");
            return value.startsWith("https://") && URL.canParse(value);
        }, "Expected a site path or HTTPS URL")
        .nullable(),
});
export const rowId = z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().max(2147483647));

export async function readBody<T>(
    c: Context,
    schema: z.ZodType<T>,
): Promise<T> {
    let body: unknown;
    try {
        body = await c.req.json();
    } catch {
        throw new HTTPException(400, {
            message: "Expected a JSON request body",
        });
    }
    return schema.parse(body);
}

export function requireRow<T>(rows: T[], label: string): T {
    const row = rows[0];
    if (!row) throw new HTTPException(404, { message: `${label} not found` });
    return row;
}
