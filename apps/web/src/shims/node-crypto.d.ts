// tsc 类型桩：浏览器端不真正使用 node:crypto（加密仅在服务端进行）。
declare module "node:crypto" {
  export const createCipheriv: any;
  export const createDecipheriv: any;
  export const randomBytes: any;
}

// 服务端 crypto.ts 使用 Buffer（全局）；浏览器端仅作类型占位，运行时不会执行。
declare var Buffer: any;
