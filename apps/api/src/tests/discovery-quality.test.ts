import { describe, it, expect } from "vitest";
import { extractOverpassPhone } from "../services/overpass.service.js";
import { validateAndNormalizePhone } from "../utils/phone.js";
import { enrichMissingBusinessContact } from "../services/google-places.service.js";

describe("discovery quality improvements", () => {
  it("extracts phone from phone, contact:phone, contact:mobile, and mobile tags", () => {
    expect(extractOverpassPhone({ phone: "9876543210" })).toBe("9876543210");
    expect(extractOverpassPhone({ "contact:phone": "9876543211" })).toBe("9876543211");
    expect(extractOverpassPhone({ "contact:mobile": "9876543212" })).toBe("9876543212");
    expect(extractOverpassPhone({ mobile: "9876543213" })).toBe("9876543213");
  });

  it("classifies +91 mobile (6-9 start) as WHATSAPP_CAPABLE and landline as LANDLINE", () => {
    const mobile = validateAndNormalizePhone("9843296007");
    expect(mobile.valid).toBe(true);
    expect(mobile.normalizedPhone).toBe("+919843296007");
    expect(mobile.capability).toBe("WHATSAPP_CAPABLE");

    const landline = validateAndNormalizePhone("+914423766535");
    expect(landline.valid).toBe(true);
    expect(landline.normalizedPhone).toBe("+914423766535");
    expect(landline.capability).toBe("LANDLINE");
  });

  it("skips Google Places enrichment when API key is missing", async () => {
    const { env } = await import("../config/env.js");
    const prev = env.GOOGLE_PLACES_API_KEY;
    env.GOOGLE_PLACES_API_KEY = undefined;
    try {
      const res = await enrichMissingBusinessContact({
        name: "Test Salon",
        location: "Hosur"
      });
      expect(res.skippedReason).toBe("GOOGLE_PLACES_API_KEY_MISSING");
    } finally {
      env.GOOGLE_PLACES_API_KEY = prev;
    }
  });
});
