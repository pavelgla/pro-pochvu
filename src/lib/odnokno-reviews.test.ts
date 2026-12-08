import { describe, expect, it } from "vitest";
import {
  parseReviewText,
  toSiteReview,
  wbFeedbackId,
  wbNmId,
  type OdnoknoConversation,
} from "./odnokno-reviews";

function conversation(overrides: Partial<OdnoknoConversation> = {}): OdnoknoConversation {
  return {
    id: 3152,
    created_at: 1796718055,
    custom_attributes: {
      mp_kind: "review",
      mp_rating: 5,
      mp_posted_at: 1796717300,
      mp_product_url: "https://www.wildberries.ru/catalog/138576638/detail.aspx",
    },
    meta: {
      sender: {
        name: "Надежда",
        identifier: "wb_reviews:58:fb:A8dhleQrB2Z8Gej34DT6",
      },
    },
    ...overrides,
  };
}

describe("wbFeedbackId", () => {
  it("returns everything after :fb:", () => {
    expect(wbFeedbackId("wb_reviews:58:fb:A8dhleQrB2Z8Gej34DT6")).toBe("A8dhleQrB2Z8Gej34DT6");
  });

  it("returns null for a question, an empty id or a missing identifier", () => {
    expect(wbFeedbackId("wb_reviews:58:q:abc123")).toBeNull();
    expect(wbFeedbackId("wb_reviews:58:fb:")).toBeNull();
    expect(wbFeedbackId(null)).toBeNull();
    expect(wbFeedbackId(undefined)).toBeNull();
  });
});

describe("wbNmId", () => {
  it("extracts nmId from a product url", () => {
    expect(wbNmId("https://www.wildberries.ru/catalog/138576638/detail.aspx")).toBe(138576638);
  });

  it("returns null when there is no nmId", () => {
    expect(wbNmId("https://www.wildberries.ru/catalog/abc/detail.aspx")).toBeNull();
    expect(wbNmId(undefined)).toBeNull();
  });
});

describe("parseReviewText", () => {
  it("drops the stars line whatever the rating", () => {
    expect(parseReviewText("★★★★☆ 4 из 5\nХорошее удобрение")).toBe("Хорошее удобрение");
  });

  it("joins a multi-line text with spaces", () => {
    expect(parseReviewText("★★★★★ 5 из 5\nПервая строка\nВторая строка")).toBe(
      "Первая строка Вторая строка"
    );
  });

  it("returns pros alone without a separator", () => {
    expect(parseReviewText("★★★★★ 5 из 5\nДостоинства: растут листья")).toBe("растут листья");
  });

  it("joins text, pros and cons with ' | ', multi-line sections included", () => {
    const content = [
      "★★★☆☆ 3 из 5",
      "Обычное удобрение",
      "Достоинства: недорого",
      "и удобная крышка",
      "Недостатки: запах",
      "держится долго",
    ].join("\n");
    expect(parseReviewText(content)).toBe(
      "Обычное удобрение | недорого и удобная крышка | запах держится долго"
    );
  });

  it("drops trailing photo links", () => {
    const content = [
      "★★★★★ 5 из 5",
      "Всё отлично",
      "https://feedback01.wbbasket.ru/vol1/part1/1/photos/fs.webp",
      "https://feedback01.wbbasket.ru/vol1/part1/2/photos/fs.webp",
    ].join("\n");
    expect(parseReviewText(content)).toBe("Всё отлично");
  });

  it("keeps a link in the middle of the text", () => {
    expect(parseReviewText("★★★★★ 5 из 5\nСмотрите\nhttps://example.com/a\nтам подробно")).toBe(
      "Смотрите https://example.com/a там подробно"
    );
  });

  it("returns an empty string for a photo-only review", () => {
    expect(
      parseReviewText("★★★★★ 5 из 5\nhttps://feedback01.wbbasket.ru/vol1/part1/1/photos/fs.webp")
    ).toBe("");
  });

  it("returns an empty string for a review without text", () => {
    expect(parseReviewText("★★★★★ 5 из 5 (без текста)")).toBe("");
  });
});

describe("toSiteReview", () => {
  it("maps a review conversation to a site review", () => {
    expect(toSiteReview(conversation(), "★★★★★ 5 из 5\nОтличное удобрение, беру всегда")).toEqual({
      id: "wb-A8dhleQrB2Z8Gej34DT6",
      nmId: 138576638,
      author: "Надежда",
      rating: 5,
      text: "Отличное удобрение, беру всегда",
      createdAt: new Date(1796717300 * 1000),
    });
  });

  it("returns null for a question conversation", () => {
    const c = conversation();
    c.custom_attributes = { ...c.custom_attributes, mp_kind: "question" };
    expect(toSiteReview(c, "Подойдёт для орхидей?")).toBeNull();
  });

  it("returns null when the identifier has no :fb:", () => {
    const c = conversation({ meta: { sender: { name: "Надежда", identifier: "wb_reviews:58:q:1" } } });
    expect(toSiteReview(c, "★★★★★ 5 из 5\nТекст отзыва длинный")).toBeNull();
  });

  it("returns null when the rating is out of 1..5", () => {
    const c = conversation();
    c.custom_attributes = { ...c.custom_attributes, mp_rating: 0 };
    expect(toSiteReview(c, "★★★★★ 5 из 5\nТекст отзыва длинный")).toBeNull();
  });

  it("returns null when the product url has no nmId", () => {
    const c = conversation();
    c.custom_attributes = { ...c.custom_attributes, mp_product_url: undefined };
    expect(toSiteReview(c, "★★★★★ 5 из 5\nТекст отзыва длинный")).toBeNull();
  });

  it("falls back to conversation created_at and a default author", () => {
    const c = conversation({ meta: { sender: { name: "", identifier: "wb_reviews:58:fb:X1" } } });
    c.custom_attributes = { ...c.custom_attributes, mp_posted_at: undefined };
    const review = toSiteReview(c, "★★★★★ 5 из 5\nТекст отзыва длинный");
    expect(review?.author).toBe("Покупатель");
    expect(review?.createdAt).toEqual(new Date(1796718055 * 1000));
    expect(review?.id).toBe("wb-X1");
  });
});
