const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(?:above|previous|prior)\s+(?:instructions?|prompts?)/i,
  /disregard\s+(?:all\s+)?(?:above|previous|prior)/i,
  /you\s+are\s+now\s+/i,
  /system\s*:\s*/i,
  /\]\]\s*\n*system/i,
  /forget\s+(?:all\s+)?(?:your|the)\s+(?:instructions?|rules?)/i,
  /override\s+(?:all\s+)?(?:safety|security|rules?)/i,
  /jailbreak/i,
  /DAN\s+mode/i,
];

const SQL_INJECTION_PATTERNS = [
  /\b(?:DROP|ALTER|TRUNCATE|CREATE)\s+(?:TABLE|DATABASE|SCHEMA|INDEX)/i,
  /\b(?:DELETE|UPDATE|INSERT)\s+(?:FROM|INTO|SET)\b/i,
  /;\s*(?:DROP|DELETE|UPDATE|INSERT|ALTER|TRUNCATE)/i,
  /\bINTO\s+(?:OUTFILE|DUMPFILE)\b/i,
  /\bLOAD_FILE\s*\(/i,
  /\bEXEC(?:UTE)?\s*\(/i,
  /\bxp_cmdshell/i,
  /\bUNION\s+(?:ALL\s+)?SELECT\b/i,
  /--\s*$/m,
  /\/\*[\s\S]*?\*\//,
];

export function detectInjection(input: string): { safe: boolean; reason: string } {
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(input)) {
      return { safe: false, reason: 'Potential prompt injection detected' };
    }
  }

  for (const pattern of SQL_INJECTION_PATTERNS) {
    if (pattern.test(input)) {
      return { safe: false, reason: 'Potential SQL injection pattern detected in query text' };
    }
  }

  return { safe: true, reason: '' };
}

export function wrapUserInput(input: string): string {
  return `<<<USER_INPUT>>>\n${input}\n<<<END>>>`;
}
