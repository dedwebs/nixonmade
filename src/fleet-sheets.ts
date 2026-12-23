import type { Env } from "./env";
import { textResponse } from "./http";
import { handleFreeDownload, handleSupport } from "./stickler";

const DOWNLOAD_PATHS = new Set(["/fleet-sheets/download", "/fleet-sheets/download/"]);
// The Mac app and its docs open this path, so it must keep working.
const DONATE_PATHS = new Set(["/fleet-sheets/support/donate", "/fleet-sheets/support/donate/"]);

/** Only these paths are handled here. Everything else under /fleet-sheets/ falls through to ASSETS. */
export function isFleetSheetsPath(pathname: string): boolean {
  return DOWNLOAD_PATHS.has(pathname) || DONATE_PATHS.has(pathname);
}

export async function handleFleetSheets(request: Request, env: Env, url: URL): Promise<Response> {
  let response: Response;
  if (DOWNLOAD_PATHS.has(url.pathname)) {
    response = await handleFreeDownload(request, env, url, "fleet-sheets");
  } else if (DONATE_PATHS.has(url.pathname)) {
    response = handleSupport(request, url, "fleet-sheets", env.FLEET_SHEETS_SUPPORT_LINK);
  } else {
    response = textResponse(url, "Not found.\n", 404);
  }
  response.headers.set("x-robots-tag", "noindex");
  return response;
}
