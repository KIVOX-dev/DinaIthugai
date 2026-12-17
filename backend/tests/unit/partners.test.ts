import { parseStory } from "../../src/import/dinamalar";
import { describe, expect, it } from "vitest";
import { mapCategory, parseFeed, parsePartnerArticle, toParagraphs } from "../../src/import/partners";

describe("parseFeed", () => {
  it("reads RSS items (plain and CDATA), newest first, ignoring non-http links", () => {
    const xml = `<rss><channel>
      <item><title><![CDATA[ பழைய செய்தி ]]></title><link>https://example.test/news/old-1</link><pubDate>Sun, 13 Dec 2026 08:00:00 +0530</pubDate></item>
      <item><title>புதிய &amp; செய்தி</title><link>https://example.test/news/new-2</link><pubDate>Sun, 13 Dec 2026 17:32:55 +0530</pubDate></item>
      <item><title>bad</title><link>javascript:alert(1)</link></item>
    </channel></rss>`;
    const items = parseFeed(xml);
    expect(items.map((i) => i.url)).toEqual(["https://example.test/news/new-2", "https://example.test/news/old-1"]);
    expect(items[0].title).toBe("புதிய & செய்தி");
    expect(items[1].title).toBe("பழைய செய்தி");
  });
});

describe("parsePartnerArticle", () => {
  const body = "முதல் வாக்கியம். ".repeat(30);
  const page = (ld: unknown) => `<html><head><meta property="og:image" content="https://img.test/og.jpg"/>
    <script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`;

  it("reads headline, body, image, date and section from NewsArticle JSON-LD (also inside @graph)", () => {
    const s = parsePartnerArticle(
      page({ "@graph": [{ "@type": "WebPage" }, { "@type": "NewsArticle", headline: "தலைப்பு", articleBody: body, image: [{ url: "https://img.test/a.jpg" }], datePublished: "2026-12-13T12:48:10Z", articleSection: "விளையாட்டு" }] }),
      "https://example.test/a",
    );
    expect(s?.title).toBe("தலைப்பு");
    expect(s?.imageUrl).toBe("https://img.test/a.jpg");
    expect(s?.section).toBe("விளையாட்டு");
    expect(s?.publishedAt?.toISOString()).toBe("2026-12-13T12:48:10.000Z");
    expect(s?.paragraphs.length).toBeGreaterThan(1);
  });

  it("falls back to og:image, and rejects pages without a real article body", () => {
    expect(parsePartnerArticle(page({ "@type": "NewsArticle", headline: "h", articleBody: body }), "u")?.imageUrl).toBe("https://img.test/og.jpg");
    expect(parsePartnerArticle(page({ "@type": "NewsArticle", headline: "h", articleBody: "short" }), "u")).toBeNull();
    expect(parsePartnerArticle(page({ "@type": "VideoObject", name: "v" }), "u")).toBeNull();
  });
});

describe("toParagraphs", () => {
  it("groups sentences in threes and stops near the length cap", () => {
    expect(toParagraphs("A. B. C. D. E.")).toEqual(["A. B. C.", "D. E."]);
    const long = toParagraphs("இது ஒரு வாக்கியம். ".repeat(500), 400);
    expect(long.join(" ").length).toBeLessThanOrEqual(450);
  });
});

describe("mapCategory", () => {
  const p = {};
  it("maps by URL path and section name", () => {
    expect(mapCategory("https://x.test/news/sports/kohli-century", "விளையாட்டு", p)).toBe("sports");
    expect(mapCategory("https://x.test/news/cinema/tamil-cinema/film", "தமிழ் சினிமா", p)).toBe("cinema");
    expect(mapCategory("https://x.test/entertainment/actor-12904818", "பொழுதுபோக்கு", p)).toBe("cinema");
    expect(mapCategory("https://x.test/education-jobs/tnpsc-group-4-exam", "கல்வி - வேலை வாய்ப்பு", p)).toBe("education");
    expect(mapCategory("https://x.test/news/tamilnadu/coimbatore-rain", "தமிழகம்", p)).toBe("coimbatore");
    expect(mapCategory("https://x.test/news/world/x", "உலகம்", p)).toBe("world");
    expect(mapCategory("https://x.test/news/tamilnadu/rain-alert", "தமிழகம்", p)).toBe("tamil-nadu");
  });
  it("sends Tamil Nadu political stories to Politics", () => {
    expect(mapCategory("https://x.test/news/tamilnadu/x", "தமிழகம்", p, "திமுக அமைச்சர் பேட்டி")).toBe("politics");
  });
  it("skips live blogs, lifestyle, astrology and unknown sections", () => {
    expect(mapCategory("https://x.test/tamilnadu/tamil-news-today-live-updates-123", "தமிழ்நாடு", p)).toBe("");
    expect(mapCategory("https://x.test/lifestyle/habits", "லைப்ஸ்டைல்", p)).toBe("");
    expect(mapCategory("https://x.test/astrology/rasi-palan", "ஜோதிடம்", p)).toBe("");
    expect(mapCategory("https://x.test/misc/thing", "misc", p)).toBe("");
  });
  it("uses a feed's default category, except for live blogs", () => {
    const biz = { defaultCategory: "business" };
    expect(mapCategory("https://x.test/news/general/whatsapp-scam-alert/articleshow/1.cms", "general", biz)).toBe("business");
    expect(mapCategory("https://x.test/markets/live-blog/1.cms", "markets", biz)).toBe("");
  });
});

describe("Dinamalar story pages", () => {
  const page = (tag: string) =>
    `<meta property="og:title" content="தலைப்பு"><${tag} class="MuiTypography-root allow-copy css-1">முதல் பத்தி.<span class="dmr-pg"></span></${tag}><${tag} class="x allow-copy">இரண்டாம் பத்தி.</${tag}>`;
  it.each(["p", "div"])("reads body paragraphs held in <%s> blocks", (tag) => {
    expect(parseStory(page(tag), "https://www.dinamalar.com/news/x/123")?.paragraphs).toEqual(["முதல் பத்தி.", "இரண்டாம் பத்தி."]);
  });
});
