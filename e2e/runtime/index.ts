// Starts each function in its own worker, as the hosted platform does.
declare const EdgeRuntime: {
  userWorkers: { create(options: unknown): Promise<{ fetch(req: Request): Promise<Response> }> };
};

Deno.serve({ port: 8081 }, async (req) => {
  const name = new URL(req.url).pathname.split("/")[1];
  if (!/^[a-z-]+$/.test(name)) return new Response("Not found", { status: 404 });
  try {
    const worker = await EdgeRuntime.userWorkers.create({
      servicePath: `/functions/${name}`,
      memoryLimitMb: 256,
      workerTimeoutMs: 150_000,
      cpuTimeSoftLimitMs: 2_000,
      cpuTimeHardLimitMs: 2_500,
      noModuleCache: false,
      envVars: Object.entries(Deno.env.toObject()),
    });
    return await worker.fetch(req);
  } catch (error) {
    console.error(name, error);
    return new Response("The function did not start", { status: 503 });
  }
});
