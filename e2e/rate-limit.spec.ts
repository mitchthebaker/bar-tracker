import { expect, test } from "@playwright/test";

test("PIN guessing is rate limited", async ({ request }) => {
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) {
    const res = await request.post("/api/session", { data: { name: "Bot", pin: `9${i}9` } });
    statuses.push(res.status());
  }
  expect(statuses).toContain(429);
  expect(statuses.filter((s) => s !== 401 && s !== 429)).toEqual([]);
});
