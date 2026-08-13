"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ApiException = exports.ERROR_CODES = void 0;
exports.apiError = apiError;
exports.ERROR_CODES = {
    VALIDATION_ERROR: "VALIDATION_ERROR",
    UNAUTHORIZED: "UNAUTHORIZED",
    FORBIDDEN: "FORBIDDEN",
    NOT_FOUND: "NOT_FOUND",
    RATE_LIMITED: "RATE_LIMITED",
    UPSTREAM_ERROR: "UPSTREAM_ERROR",
    INTERNAL: "INTERNAL",
};
function apiError(code, message, details) {
    return { success: false, error: { code, message, details } };
}
class ApiException extends Error {
    code;
    status;
    details;
    constructor(code, message, status = 400, details) {
        super(message);
        this.code = code;
        this.status = status;
        this.details = details;
    }
}
exports.ApiException = ApiException;
