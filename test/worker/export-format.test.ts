import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "../../src/worker/csv";
import { formatLocalTime, toCsvRows } from "../../src/worker/report";
import { buildXlsx, columnName, escapeXml, sanitizeSheetName } from "../../src/worker/xlsx";

describe("csv", () => {
  it("escapes cells per RFC 4180", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(12.5)).toBe("12.5");
    expect(csvCell(-3)).toBe("-3");
    expect(csvCell("plain")).toBe("plain");
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });

  it("neutralises formula injection in text", () => {
    for (const evil of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"]) {
      expect(csvCell(evil).replace(/^"/, "").startsWith("'")).toBe(true);
    }
  });

  it("joins rows with CRLF", () => {
    expect(toCsv([["a", 1], ["b", null]])).toBe("a,1\r\nb,\r\n");
  });

  it("flattens styled cells", () => {
    expect(toCsvRows([["x", { value: 1.5, style: "currency" }, null, 2]])).toEqual([["x", 1.5, null, 2]]);
  });
});

describe("xlsx", () => {
  it("names columns like Excel", () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  });

  it("escapes XML and strips invalid control characters", () => {
    expect(escapeXml(`<a href="x">&</a>\u0001`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  });

  it("sanitises sheet names", () => {
    expect(sanitizeSheetName("Sales: Day/Night [1]")).toBe("Sales  Day Night  1");
    expect(sanitizeSheetName("x".repeat(40))).toHaveLength(31);
    expect(sanitizeSheetName("???")).toBe("Sheet");
  });

  it("builds a valid workbook package", () => {
    const bytes = buildXlsx([
      {
        name: "Data",
        rows: [
          ["Name", "Qty", "Price", 2026],
          ["Wine <red>", 3, { value: 8.5, style: "currency" }, { value: 1.25, style: "decimal" }],
          [null, Number.NaN, null, "x"],
        ],
      },
      { name: "Empty", rows: [] },
      { name: "One", rows: [["Only header"]] },
    ]);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
      "xl/worksheets/sheet3.xml",
    ]);
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Name</t></is></c>');
    expect(sheet).toContain('<c r="D1" s="1"><v>2026</v></c>');
    expect(sheet).toContain("Wine &lt;red&gt;");
    expect(sheet).toContain('<c r="B2"><v>3</v></c>');
    expect(sheet).toContain('<c r="C2" s="2"><v>8.5</v></c>');
    expect(sheet).toContain('<c r="D2" s="3"><v>1.25</v></c>');
    expect(sheet).toContain('<c r="B3"><v>0</v></c>');
    expect(sheet).toContain('state="frozen"');
    expect(strFromU8(files["xl/worksheets/sheet2.xml"]!)).not.toContain("<cols>");
    expect(strFromU8(files["xl/worksheets/sheet3.xml"]!)).not.toContain("frozen");
    expect(strFromU8(files["[Content_Types].xml"]!)).toContain("/xl/worksheets/sheet3.xml");
  });
});

describe("formatLocalTime", () => {
  it("formats in the given time zone", () => {
    expect(formatLocalTime("2026-12-13T01:30:05.000Z", "America/Los_Angeles")).toBe("2026-12-12 17:30:05");
    expect(formatLocalTime("2026-12-13T00:00:00.000Z", "UTC")).toBe("2026-12-13 00:00:00");
  });
});
