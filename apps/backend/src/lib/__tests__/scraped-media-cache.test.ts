import { afterEach, describe, expect, test } from "bun:test";
import {
  deleteScrapedCoversDir,
  isRemoteHttpUrl,
  isScrapedMediaSlot,
  localizeScrapedMedia,
  readScrapedMediaFile,
} from "../scraped-media-cache";

const TEST_ITEM_ID = 999991;
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  deleteScrapedCoversDir(TEST_ITEM_ID);
});

describe("scraped-media-cache", () => {
  test("validates slots and remote HTTP URLs", () => {
    expect(isScrapedMediaSlot("cover")).toBe(true);
    expect(isScrapedMediaSlot("box2d")).toBe(true);
    expect(isScrapedMediaSlot("screenshot")).toBe(true);
    expect(isScrapedMediaSlot("invalid")).toBe(false);

    expect(isRemoteHttpUrl("https://example.com/a.png")).toBe(true);
    expect(isRemoteHttpUrl("http://example.com/a.jpg")).toBe(true);
    expect(isRemoteHttpUrl("/api/items/1/scraped-media/cover")).toBe(false);
    expect(isRemoteHttpUrl(null)).toBe(false);
  });

  test("downloads media and cover locally, deduplicating identical coverUrl", async () => {
    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(PNG_BYTES, {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    }) as typeof fetch;

    const result = await localizeScrapedMedia(TEST_ITEM_ID, {
      coverUrl: "https://example.com/box.png",
      media: {
        box2dUrl: "https://example.com/box.png",
        support2dUrl: "https://example.com/cart.png",
        screenshotUrl: "https://example.com/ss.png",
        marqueeUrl: null,
        titleScreenUrl: null,
      },
    });

    // coverUrl matched box2dUrl so only 3 downloads should happen
    expect(requestedUrls.length).toBe(3);
    expect(result.media?.box2dUrl).toMatch(
      new RegExp(`^/api/items/${TEST_ITEM_ID}/scraped-media/box2d\\?v=\\d+$`),
    );
    expect(result.coverUrl).toBe(result.media?.box2dUrl);
    expect(result.media?.support2dUrl).toMatch(
      new RegExp(`^/api/items/${TEST_ITEM_ID}/scraped-media/support2d\\?v=\\d+$`),
    );
    expect(result.media?.screenshotUrl).toMatch(
      new RegExp(`^/api/items/${TEST_ITEM_ID}/scraped-media/screenshot\\?v=\\d+$`),
    );

    const saved = readScrapedMediaFile(TEST_ITEM_ID, "box2d");
    expect(saved).not.toBeNull();
    expect(saved?.contentType).toBe("image/png");
    expect(Array.from(saved!.data)).toEqual(Array.from(PNG_BYTES));
  });

  test("keeps original URL when download fails", async () => {
    globalThis.fetch = (async () => new Response("Not Found", { status: 404 })) as typeof fetch;

    const result = await localizeScrapedMedia(TEST_ITEM_ID, {
      coverUrl: "https://example.com/missing.png",
      media: {
        box2dUrl: "https://example.com/missing.png",
      },
    });

    expect(result.coverUrl).toBe("https://example.com/missing.png");
    expect(result.media?.box2dUrl).toBe("https://example.com/missing.png");
    expect(readScrapedMediaFile(TEST_ITEM_ID, "box2d")).toBeNull();
  });
});
