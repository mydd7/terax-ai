import { ChatMarkdown } from "@/features/chat/ChatMarkdown";
import { renderMarkdown } from "@/features/markdown/renderMarkdown";
import {
  readTerminalClipboard,
  writeTerminalClipboard,
} from "@/features/terminal/lib/terminalClipboard";
import { cleanup, fireEvent, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  readText: vi.fn<() => Promise<string>>(),
  writeText: vi.fn<(text: string) => Promise<void>>(),
}));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => native);

let preview: AbortController;
beforeEach(() => {
  preview = new AbortController();
  vi.resetAllMocks();
  vi.stubGlobal("isTauri", true);
  vi.stubGlobal("navigator", {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
});
afterEach(() => {
  preview.abort();
  cleanup();
  vi.unstubAllGlobals();
});

function previewButton(text: string) {
  const { fragment } = renderMarkdown(
    {
      type: "root",
      children: [
        {
          type: "element",
          tagName: "pre",
          children: [
            {
              type: "element",
              tagName: "code",
              properties: { className: ["language-text"] },
              children: [{ type: "text", value: `${text}\n` }],
            },
          ],
        },
      ],
    },
    { path: "/repo/test.md", boundary: "/repo", signal: preview.signal },
  );
  const copy = fragment.querySelector<HTMLButtonElement>(
    '[aria-label="Copy code"]',
  );
  if (!copy) throw new Error("Missing Markdown copy button");
  return copy;
}

function chatButton(text: string, onError?: (error: unknown) => void) {
  const view = render(() => (
    <ChatMarkdown text={`\`\`\`text\n${text}\n\`\`\``} onError={onError} />
  ));
  return view.getByRole("button", { name: "Copy code" });
}

it.each([
  ["chat", chatButton],
  ["Markdown preview", previewButton],
] as const)(
  "pastes code from %s after a slow terminal copy",
  async (_, button) => {
    const text = "git status\ngit diff";
    const copy = button(text);
    let finish!: (text: string) => void;
    const previous = writeTerminalClipboard(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(copy);
    const paste = readTerminalClipboard();
    finish("older output");
    await previous;
    await expect(paste).resolves.toBe(text);
    expect(native.writeText.mock.calls).toEqual([["older output"], [text]]);
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  },
);

it("does not paste stale text after a failed chat copy and allows retry", async () => {
  const report = vi.fn();
  const copy = chatButton("git status", report);
  const error = new Error("Copy failed");
  native.writeText.mockRejectedValueOnce(error);
  fireEvent.click(copy);
  await expect(readTerminalClipboard()).resolves.toBeNull();
  expect(report).toHaveBeenCalledWith(error);
  expect(copy.textContent).toBe("Copy code");
  expect(native.readText).not.toHaveBeenCalled();

  fireEvent.click(copy);
  await expect(readTerminalClipboard()).resolves.toBe("git status");
});
