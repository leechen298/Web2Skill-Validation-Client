export const EvaluationErrorCode = {
  REJECTED_INPUT: "REJECTED_INPUT",
  INVALID_BASELINE: "INVALID_BASELINE",
  EVALUATOR_UNAVAILABLE: "EVALUATOR_UNAVAILABLE",
  REPORT_BLOCKED: "REPORT_BLOCKED",
} as const;

export type EvaluationErrorCode = (typeof EvaluationErrorCode)[keyof typeof EvaluationErrorCode];

export class EvaluationBoundaryError extends Error {
  readonly code: EvaluationErrorCode;

  constructor(code: EvaluationErrorCode) {
    super(code);
    this.name = "EvaluationBoundaryError";
    this.code = code;
  }
}

export function boundaryErrorCode(error: unknown): EvaluationErrorCode | undefined {
  return error instanceof EvaluationBoundaryError ? error.code : undefined;
}
