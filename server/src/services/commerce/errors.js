class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

const E = {
  badRequest: (message, details) => new ApiError(400, "invalid_input", message, details),
  unauthorized: (message = "Authentication required.", code = "unauthorized") => new ApiError(401, code, message),
  forbidden: (message = "You do not have access to this resource.") => new ApiError(403, "forbidden", message),
  notFound: (what = "Resource") => new ApiError(404, "not_found", `${what} not found.`),
  conflict: (code, message, details) => new ApiError(409, code, message, details),
  unprocessable: (code, message, details) => new ApiError(422, code, message, details),
  tooMany: (message, retryAfterSec) => {
    const e = new ApiError(429, "rate_limited", message);
    e.retryAfterSec = retryAfterSec;
    return e;
  },
  unavailable: (message) => new ApiError(503, "unavailable", message),
};

module.exports = { ApiError, E };
