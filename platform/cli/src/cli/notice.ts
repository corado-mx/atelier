// The one shape for refusals and warnings, shared by every layer.

/** A refusal or a warning, with a stable code. */
export interface Notice {
  /** Stable code, such as `usage`, `invalid-manifest`, or `probe-failed`. */
  readonly code: string;
  /** One line for people. */
  readonly message: string;
}
