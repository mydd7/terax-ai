import { isTauri } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";

const COPY_TIMEOUT_MS = 3000;

// All native text copies in this webview compete for the same clipboard.
export let pendingNativeWrite: Promise<string> | null = null;

// A stalled selection or path lookup must not block unrelated copies.
async function resolveClipboardText(source: Promise<string>): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(resolve, COPY_TIMEOUT_MS, null);
  });
  try {
    const text = await Promise.race([source, deadline]);
    if (!text) throw new Error("Clipboard text is unavailable");
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function checkSource(isCurrent?: () => boolean): void {
  if (isCurrent && !isCurrent())
    throw new Error("Copy source is no longer available");
}

/** Copy plain text in the main window. Browser previews keep the user gesture. */
export async function writeClipboardText(
  source: string | Promise<string>,
  isCurrent?: () => boolean,
): Promise<void> {
  const text =
    typeof source === "string" ? source : resolveClipboardText(source);
  if (!isTauri()) {
    const value = typeof text === "string" ? text : await text;
    checkSource(isCurrent);
    if (!navigator.clipboard) throw new Error("Clipboard is unavailable");
    return navigator.clipboard.writeText(value);
  }

  const write = async (previous: Promise<string> | null) => {
    // Observe a failed lookup immediately, but never overtake an older copy.
    const [, result] = await Promise.allSettled([previous, text]);
    if (result.status === "rejected") throw result.reason;
    checkSource(isCurrent);
    await writeText(result.value);
    return result.value;
  };
  const pending = write(pendingNativeWrite);
  pendingNativeWrite = pending;
  try {
    await pending;
  } finally {
    if (pendingNativeWrite === pending) pendingNativeWrite = null;
  }
}
