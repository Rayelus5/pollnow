import { mapWithBudget } from "@/lib/concurrency";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("mapWithBudget", () => {
    test("respeta el límite de concurrencia y conserva el orden", async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        const res = await mapWithBudget(
            [1, 2, 3, 4, 5, 6, 7],
            async (n) => {
                inFlight++;
                maxInFlight = Math.max(maxInFlight, inFlight);
                await sleep(5);
                inFlight--;
                return n * 10;
            },
            { concurrency: 3, budgetMs: 10_000 }
        );
        expect(maxInFlight).toBe(3);
        expect(res.map((r) => (r.status === "fulfilled" ? r.value : null))).toEqual([10, 20, 30, 40, 50, 60, 70]);
    });

    test("los errores se capturan por elemento sin parar el resto", async () => {
        const res = await mapWithBudget(
            ["ok", "bad", "ok"],
            async (s) => {
                if (s === "bad") throw new Error("boom");
                return s;
            },
            { concurrency: 2, budgetMs: 10_000 }
        );
        expect(res[0]).toEqual({ status: "fulfilled", value: "ok" });
        expect(res[1].status).toBe("rejected");
        expect(res[2]).toEqual({ status: "fulfilled", value: "ok" });
    });

    test("al agotar el presupuesto, los pendientes se marcan como skipped", async () => {
        let t = 0;
        const now = () => t;
        const res = await mapWithBudget(
            [1, 2, 3, 4],
            async (n) => {
                t += 100; // cada tarea "consume" 100ms del reloj falso
                return n;
            },
            { concurrency: 1, budgetMs: 150, now }
        );
        expect(res.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "skipped", "skipped"]);
    });

    test("lista vacía", async () => {
        expect(await mapWithBudget([], async () => 1, { concurrency: 4, budgetMs: 1 })).toEqual([]);
    });
});
