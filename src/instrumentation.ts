/** Starts the watcher inside the web server, so one process is the whole app. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.RIPCORD_WATCH === "off") return;
  const { service } = await import("./lib/server/service");
  service().start();
}
