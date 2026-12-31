import { describe, expect, it } from "vitest";
import { cardFactChips, type CardFactsInput } from "./card";

const home: CardFactsInput = {
  category: "apartment",
  bedrooms: 3,
  bathrooms: 2,
  areaSqm: 130,
  landSize: null,
  landSizeUnit: null,
  parkingSpaces: 1,
};

describe("cardFactChips", () => {
  it("gives a home its beds, baths, floor area and parking, short value plus full label", () => {
    expect(cardFactChips(home)).toEqual([
      { kind: "beds", value: "3", label: "3 beds" },
      { kind: "baths", value: "2", label: "2 baths" },
      { kind: "area", value: "130 m²", label: "130 m²" },
      { kind: "parking", value: "1", label: "1 parking" },
    ]);
  });

  it("shows a studio as Studio and leaves out facts the listing doesn't give", () => {
    expect(cardFactChips({ ...home, bedrooms: 0, areaSqm: null, parkingSpaces: null })).toEqual([
      { kind: "beds", value: "Studio", label: "Studio" },
      { kind: "baths", value: "2", label: "2 baths" },
    ]);
  });

  it("gives commercial space its floor area and parking only", () => {
    expect(cardFactChips({ ...home, category: "commercial" }).map((c) => c.kind)).toEqual(["area", "parking"]);
  });

  it("gives land its size, or nothing without a unit", () => {
    const land: CardFactsInput = { ...home, category: "land", landSize: 0.5, landSizeUnit: "acre" };
    expect(cardFactChips(land)).toEqual([{ kind: "land", value: "0.5 acres", label: "0.5 acres" }]);
    expect(cardFactChips({ ...land, landSizeUnit: null })).toEqual([]);
  });
});
