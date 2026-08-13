"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.toSSE = toSSE;
/** 将事件序列化为 SSE `data:` 行。 */
function toSSE(event) {
    return `data: ${JSON.stringify(event)}\n\n`;
}
