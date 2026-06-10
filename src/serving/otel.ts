let tracer: OTelTracer | null = null;

interface OTelSpan {
  setAttribute(key: string, value: string | number | boolean): void;
  setStatus(status: { code: number; message?: string }): void;
  end(): void;
}

interface OTelTracer {
  startSpan(name: string): OTelSpan;
}

const noopSpan: OTelSpan = {
  setAttribute() {},
  setStatus() {},
  end() {},
};

const noopTracer: OTelTracer = {
  startSpan() { return noopSpan; },
};

export function setOTelTracer(t: OTelTracer): void {
  tracer = t;
}

export function getTracer(): OTelTracer {
  return tracer ?? noopTracer;
}

export function startSpan(name: string): OTelSpan {
  return getTracer().startSpan(name);
}
