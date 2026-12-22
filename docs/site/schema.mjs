// Checks a value against the OpenAPI description. The same strict rules as src/tests/ChecksApi.php:
// nothing missing, and nothing that isn't described.

export function resolve(spec, schema) {
  while (schema.$ref) {
    const ref = schema.$ref;
    schema = ref
      .slice(2)
      .split("/")
      .reduce((at, part) => at?.[part], spec);
    if (!schema) throw new Error(`Nothing at ${ref}`);
  }
  return schema;
}

const typeOf = (v) =>
  v === null
    ? "null"
    : Array.isArray(v)
      ? "array"
      : Number.isInteger(v)
        ? "integer"
        : typeof v;

export function problems(spec, value, schema, at) {
  schema = resolve(spec, schema);
  if (schema.oneOf) {
    const tries = schema.oneOf.map((s) => problems(spec, value, s, at));
    if (tries.some((t) => t.length === 0)) return [];
    return value === null ? [`${at}: null is not described`] : tries[0];
  }
  const type = typeOf(value);
  if (!schema.type) throw new Error(`${at} has no type in the description`);
  const types = [schema.type].flat();
  if (
    !types.includes(type) &&
    !(type === "integer" && types.includes("number"))
  ) {
    return [`${at}: ${type}, described as ${types.join(" or ")}`];
  }
  const out = [];
  if (schema.enum && !schema.enum.includes(value)) {
    out.push(
      `${at}: ${JSON.stringify(value)} is not one of the described values`,
    );
  }
  if (type === "string" && schema.format === "date-time") {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|\+00:00)$/.test(value))
      out.push(`${at}: '${value}' is not ISO 8601 in UTC`);
  }
  if (
    type === "string" &&
    schema.format === "uri" &&
    !/^https?:\/\//.test(value)
  ) {
    out.push(`${at}: '${value}' is not a full address`);
  }
  if (type === "array") {
    value.forEach((item, i) =>
      out.push(...problems(spec, item, schema.items, `${at}[${i}]`)),
    );
  }
  if (type === "object") {
    for (const k of schema.required ?? []) {
      if (!Object.hasOwn(value, k)) out.push(`${at}.${k}: missing`);
    }
    for (const [k, v] of Object.entries(value)) {
      const rule = Object.hasOwn(schema.properties ?? {}, k)
        ? schema.properties[k]
        : schema.additionalProperties;
      out.push(
        ...(rule && typeof rule === "object"
          ? problems(spec, v, rule, `${at}.${k}`)
          : [`${at}.${k}: not in the description`]),
      );
    }
  }
  return out;
}
