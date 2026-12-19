/* Native share helper. Uses the Web Share API (with files where supported) and
 * falls back to a plain download. Dependencies are injectable for tests.
 *
 *   const outcome = await shareResult({ title, text, url, files: [File] });
 *   outcome: "shared" | "cancelled" | "downloaded" | "copied" | "unsupported"
 */

export function canShareFiles(files, nav = typeof navigator !== "undefined" ? navigator : undefined) {
  return Boolean(
    files?.length && typeof nav?.share === "function" && typeof nav?.canShare === "function" && nav.canShare({ files }),
  );
}

function downloadFile(file, doc, urlApi) {
  const href = urlApi.createObjectURL(file);
  const a = doc.createElement("a");
  a.href = href;
  a.download = file.name || "styllo";
  a.rel = "noopener";
  doc.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a tick to start the download before releasing the blob.
  setTimeout(() => urlApi.revokeObjectURL(href), 1000);
}

export async function shareResult(
  { title, text, url, files } = {},
  env = {
    nav: typeof navigator !== "undefined" ? navigator : undefined,
    doc: typeof document !== "undefined" ? document : undefined,
    urlApi: typeof URL !== "undefined" ? URL : undefined,
  },
) {
  const { nav, doc, urlApi } = env;
  const hasFiles = Boolean(files?.length);

  if (typeof nav?.share === "function") {
    const data = { title, text, url };
    if (hasFiles) {
      if (canShareFiles(files, nav)) data.files = files;
      else if (!url && !text) return fallbackDownload(files, doc, urlApi);
    }
    try {
      await nav.share(data);
      return "shared";
    } catch (err) {
      if (err?.name === "AbortError") return "cancelled";
      // fall through to the fallback for any other share failure
    }
  }

  if (hasFiles) return fallbackDownload(files, doc, urlApi);
  const payload = [text, url].filter(Boolean).join(" ");
  if (payload && typeof nav?.clipboard?.writeText === "function") {
    try {
      await nav.clipboard.writeText(payload);
      return "copied";
    } catch {
      return "unsupported";
    }
  }
  return "unsupported";
}

function fallbackDownload(files, doc, urlApi) {
  if (!doc || !urlApi?.createObjectURL) return "unsupported";
  for (const file of files) downloadFile(file, doc, urlApi);
  return "downloaded";
}
