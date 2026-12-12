// Reads one UTC day's exported Worker JSON lines. Does not call the API.
import { createInterface } from "node:readline";

const day = process.argv[2] ?? new Date().toISOString().slice(0, 10);
const counts = new Map<string, number>();
let total = 0,
    failed = 0;
function parse(input: unknown): Record<string, unknown> | null {
    try {
        const value = typeof input === "string" ? JSON.parse(input) : input;
        return value && typeof value === "object" ? value : null;
    } catch {
        return null;
    }
}
for await (const line of createInterface({ input: process.stdin })) {
    const record = parse(line);
    const event = parse(record?.message) ?? record;
    if (event?.event !== "api_request" || event.day !== day) continue;
    const key = `${event.method} ${event.route}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    total++;
    if (Number(event.status) >= 400) failed++;
}
if (!total) {
    console.error("No matching request records for", day);
    process.exitCode = 1;
} else {
    console.table(
        [...counts]
            .sort((a, b) => b[1] - a[1])
            .map(([route, requests]) => ({ route, requests })),
    );
    console.log({
        day,
        total,
        failed,
        remaining: 100000 - total,
        mode: total >= 80000 ? "conserve" : "normal",
    });
}
