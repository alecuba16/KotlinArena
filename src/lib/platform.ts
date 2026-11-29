// File saving, sharing and printing. window.JavaArena (a JS bridge some host
// environments can inject) is used when present, and the normal web APIs serve
// everywhere else.

type HostBridge = {
  downloadFile(name: string, mime: string, base64: string): void;
  shareText(text: string, url?: string): void;
  shareFile(name: string, mime: string, base64: string, text: string): void;
  print(jobName: string): void;
};

declare global {
  interface Window {
    JavaArena?: HostBridge;
  }
}

export function inApp(): boolean {
  return typeof window !== "undefined" && window.JavaArena != null;
}

async function toBase64(blob: Blob): Promise<string> {
  // A progress export is a few MB at most; fine as a JS string.
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Save a file to the user's device. Returns true when handled by the host bridge. */
export async function saveFile(name: string, mime: string, blob: Blob): Promise<boolean> {
  if (inApp()) {
    window.JavaArena!.downloadFile(name, mime, await toBase64(blob));
    return true;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return false;
}

/** Share text and an optional link. Returns true when handled by the host bridge or the web share sheet. */
export function shareText(text: string, url?: string): boolean {
  if (inApp()) {
    window.JavaArena!.shareText(text, url);
    return true;
  }
  if (navigator.share) {
    void navigator.share({ title: "Kotlin Arena", text, url }).catch(() => {});
    return true;
  }
  return false;
}

/** Share a file (image, JSON export) with the system share sheet. Returns the path taken. */
export async function shareFile(name: string, mime: string, blob: Blob, text: string): Promise<"app" | "web" | "download"> {
  if (inApp()) {
    window.JavaArena!.shareFile(name, mime, await toBase64(blob), text);
    return "app";
  }
  const file = new File([blob], name, { type: mime });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return "web";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "web";
    }
  }
  await saveFile(name, mime, blob);
  return "download";
}

/** Print the current page (the record page, mainly). Returns true when handled by the host bridge. */
export function print(jobName: string): boolean {
  if (inApp()) {
    window.JavaArena!.print(jobName);
    return true;
  }
  window.print();
  return false;
}