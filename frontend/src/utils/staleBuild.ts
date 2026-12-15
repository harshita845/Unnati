// After a deploy, a tab opened earlier can ask for page files from the old build. Reloading once
// loads the new build. The timestamp stops a reload loop if the file is missing for another reason.
const KEY = "stale-build-reload-at";

export const isStaleBuildError = (error: unknown): boolean => {
  const msg = String((error as any)?.message ?? error ?? "");
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk .* failed|ChunkLoadError/i.test(msg);
};

/** Reloads the page unless it already did so in the last 30 seconds. Returns true if it reloads. */
export const reloadForNewBuild = (): boolean => {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // sessionStorage unavailable: still reload once
  }
  window.location.reload();
  return true;
};
