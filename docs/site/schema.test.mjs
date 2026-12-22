import assert from "node:assert/strict";
import { test } from "node:test";
import { problems } from "./schema.mjs";

const spec = {
  components: {
    schemas: {
      Site: {
        type: "object",
        properties: {
          id: { type: "integer" },
          score: { type: ["number", "null"] },
          level: { type: "string", enum: ["good", "poor"] },
          at: { type: "string", format: "date-time" },
          url: { type: "string", format: "uri" },
          tags: { type: "array", items: { type: "string" } },
          counts: { type: "object", additionalProperties: { type: "integer" } },
          parent: { oneOf: [{ $ref: "#/components/schemas/Site" }, { type: "null" }] },
        },
        required: ["id"],
      },
    },
  },
};
const check = (value) => problems(spec, value, { $ref: "#/components/schemas/Site" }, "site");

test("a value that matches has no problems", () => {
  const site = {
    id: 1, score: 5, level: "good", at: "2026-12-22T10:00:00Z", url: "https://a.example",
    tags: ["x"], counts: { a: 1 }, parent: { id: 2, score: null, parent: null },
  };
  assert.deepEqual(check(site), []);
});

for (const [name, value, expected] of [
  ["a missing field", {}, "site.id: missing"],
  ["a field that isn't described", { id: 1, extra: 1 }, "site.extra: not in the description"],
  ["a name every object has", { id: 1, constructor: 1 }, "site.constructor: not in the description"],
  ["the wrong type", { id: "1" }, "site.id: string, described as integer"],
  ["a fraction for a whole number", { id: 1.5 }, "site.id: number, described as integer"],
  ["null where it isn't allowed", { id: null }, "site.id: null, described as integer"],
  ["an unknown value", { id: 1, level: "ni" }, 'site.level: "ni" is not one of the described values'],
  ["a time that isn't UTC", { id: 1, at: "2026-12-22 10:00" }, "site.at: '2026-12-22 10:00' is not ISO 8601 in UTC"],
  ["an address that isn't http", { id: 1, url: "javascript:x" }, "site.url: 'javascript:x' is not a full address"],
  ["a problem inside a list", { id: 1, tags: [1] }, "site.tags[0]: integer, described as string"],
  ["a problem inside a map", { id: 1, counts: { a: "1" } }, "site.counts.a: string, described as integer"],
  ["a problem inside something that can be null", { id: 1, parent: {} }, "site.parent.id: missing"],
]) {
  test(`finds ${name}`, () => assert.deepEqual(check(value), [expected]));
}
