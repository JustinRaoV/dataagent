import type { ZodType } from 'zod';

export function zodToJsonSchema(schema: ZodType<unknown>): Record<string, unknown> {
  const def = (schema as any)._def;
  return zodDefToJsonSchema(def);
}

function zodDefToJsonSchema(def: any): Record<string, unknown> {
  const typeName = def.typeName;

  switch (typeName) {
    case 'ZodObject': {
      const shape = def.shape();
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, val] of Object.entries(shape)) {
        const fieldDef = (val as any)._def;
        if (fieldDef.typeName === 'ZodOptional') {
          properties[key] = zodDefToJsonSchema(fieldDef.innerType._def);
        } else {
          properties[key] = zodDefToJsonSchema(fieldDef);
          required.push(key);
        }
      }
      return { type: 'object', properties, required };
    }
    case 'ZodString':
      return { type: 'string' };
    case 'ZodNumber':
      return { type: 'number' };
    case 'ZodBoolean':
      return { type: 'boolean' };
    case 'ZodArray':
      return { type: 'array', items: zodDefToJsonSchema(def.type._def) };
    case 'ZodEnum':
      return { type: 'string', enum: def.values };
    case 'ZodLiteral':
      return { type: typeof def.value, const: def.value };
    case 'ZodNullable':
      return { ...zodDefToJsonSchema(def.innerType._def), nullable: true };
    case 'ZodOptional':
      return zodDefToJsonSchema(def.innerType._def);
    case 'ZodDefault':
      return zodDefToJsonSchema(def.innerType._def);
    case 'ZodUnion': {
      const options = def.options.map((o: any) => zodDefToJsonSchema(o._def));
      return { anyOf: options };
    }
    default:
      return { type: 'string' };
  }
}
