import { describe, it, expect } from "vitest";
import { formatarData } from "./datas.js";

describe("formatarData", () => {
  it("formata YYYY-MM-DD sem deslocar o dia por timezone", () => {
    // new Date("2026-07-15") é meia-noite UTC → em UTC-3 exibiria 14/07.
    expect(formatarData("2026-07-15")).toBe("15/07/2026");
    expect(formatarData("2026-01-01")).toBe("01/01/2026");
  });

  it("aceita ISO com hora usando só a parte da data", () => {
    expect(formatarData("2026-07-15T14:30:00.000Z")).toBe("15/07/2026");
  });

  it("devolve — para ausente ou inválida", () => {
    expect(formatarData(null)).toBe("—");
    expect(formatarData(undefined)).toBe("—");
    expect(formatarData("")).toBe("—");
    expect(formatarData("not-a-date")).toBe("—");
  });
});
