// src/lib/concurrency.ts
//
// Ejecuta `fn` sobre una lista con un máximo de tareas simultáneas y un
// presupuesto de tiempo total: cuando se agota, los elementos que aún no
// habían empezado se devuelven como `skipped` (útil dentro de una función
// serverless con maxDuration). El resultado conserva el orden de entrada.

export type BudgetResult<R> =
    | { status: "fulfilled"; value: R }
    | { status: "rejected"; reason: unknown }
    | { status: "skipped" };

export async function mapWithBudget<T, R>(
    items: T[],
    fn: (item: T, index: number) => Promise<R>,
    opts: { concurrency: number; budgetMs: number; now?: () => number }
): Promise<BudgetResult<R>[]> {
    const now = opts.now ?? Date.now;
    const start = now();
    const results: BudgetResult<R>[] = new Array(items.length);
    let next = 0;

    const worker = async () => {
        while (next < items.length) {
            const i = next++;
            if (now() - start >= opts.budgetMs) {
                results[i] = { status: "skipped" };
                continue;
            }
            try {
                results[i] = { status: "fulfilled", value: await fn(items[i], i) };
            } catch (reason) {
                results[i] = { status: "rejected", reason };
            }
        }
    };

    const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency, items.length)) }, worker);
    await Promise.all(workers);
    return results;
}
