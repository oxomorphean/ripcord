/** Starts the watcher inside the web server, when there is a partner key for it to work with. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.RIPCORD_WATCH === "off") return;
  const { app } = await import("./lib/server/app");
  app().agents?.start();
}
