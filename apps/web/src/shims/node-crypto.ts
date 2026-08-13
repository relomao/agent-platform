// 浏览器端桩：加密仅在服务端（API）进行，前端永不调用。
export const createCipheriv = () => {
  throw new Error("node:crypto 仅在服务端可用");
};
export const createDecipheriv = () => {
  throw new Error("node:crypto 仅在服务端可用");
};
export const randomBytes = () => {
  throw new Error("node:crypto 仅在服务端可用");
};
export default {};
